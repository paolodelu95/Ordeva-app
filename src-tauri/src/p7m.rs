//! Estrazione del contenuto da una fattura firmata `.p7m` (CAdES, busta CMS
//! `SignedData` con contenuto incorporato).
//!
//! Non si verifica la firma: per registrare una fattura passiva non serve e lo
//! SdI l'ha già controllata prima di recapitarla. Si tira fuori solo l'XML.
//!
//! I file reali sono spesso BER e non DER (lunghezze indefinite, OCTET STRING
//! spezzati a pezzi), e a volte arrivano codificati in base64: i crate DER-only
//! li rifiutano, quindi qui c'è un lettore BER minimo e tollerante.

use base64::Engine;

/// OID 1.2.840.113549.1.7.2 (signedData), codificato.
const OID_SIGNED_DATA: &[u8] = &[0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02];
const MAX_PROFONDITA: u8 = 32;

/// Elemento BER: tag (primo byte), costruito o primitivo, contenuto.
struct Tlv<'a> {
    tag: u8,
    costruito: bool,
    /// Contenuto (per lunghezza indefinita: senza l'end-of-contents finale).
    valore: &'a [u8],
    /// Byte totali occupati dall'elemento, intestazione compresa.
    totale: usize,
}

fn leggi_tlv(buf: &[u8], prof: u8) -> Result<Tlv<'_>, String> {
    if prof > MAX_PROFONDITA {
        return Err("struttura .p7m troppo annidata".into());
    }
    let &tag = buf.first().ok_or("file .p7m troncato")?;
    if tag & 0x1f == 0x1f {
        return Err("tag BER multi-byte non supportato".into());
    }
    let costruito = tag & 0x20 != 0;
    let &l0 = buf.get(1).ok_or("file .p7m troncato")?;
    let (lunghezza, testa) = if l0 == 0x80 {
        (None, 2)
    } else if l0 & 0x80 == 0 {
        (Some(l0 as usize), 2)
    } else {
        let n = (l0 & 0x7f) as usize;
        if n == 0 || n > 4 {
            return Err("lunghezza BER non valida".into());
        }
        let byte = buf.get(2..2 + n).ok_or("file .p7m troncato")?;
        let v = byte.iter().fold(0usize, |acc, &b| (acc << 8) | b as usize);
        (Some(v), 2 + n)
    };
    match lunghezza {
        Some(l) => {
            let fine = testa.checked_add(l).ok_or("lunghezza BER non valida")?;
            let valore = buf.get(testa..fine).ok_or("file .p7m troncato")?;
            Ok(Tlv { tag, costruito, valore, totale: fine })
        }
        None => {
            if !costruito {
                return Err("lunghezza indefinita su un elemento primitivo".into());
            }
            // Si scorrono i figli fino all'end-of-contents (00 00).
            let mut pos = testa;
            loop {
                let resto = buf.get(pos..).ok_or("file .p7m troncato")?;
                if resto.len() >= 2 && resto[0] == 0 && resto[1] == 0 {
                    return Ok(Tlv { tag, costruito, valore: &buf[testa..pos], totale: pos + 2 });
                }
                pos += leggi_tlv(resto, prof + 1)?.totale;
            }
        }
    }
}

/// Figli di un elemento costruito.
fn figli(valore: &[u8], prof: u8) -> Result<Vec<Tlv<'_>>, String> {
    let mut out = Vec::new();
    let mut pos = 0;
    while pos < valore.len() {
        let t = leggi_tlv(&valore[pos..], prof + 1)?;
        pos += t.totale;
        out.push(t);
    }
    Ok(out)
}

/// Contenuto di un OCTET STRING, anche se spezzato in pezzi (BER costruito).
fn octet_string(t: &Tlv, prof: u8) -> Result<Vec<u8>, String> {
    if t.tag & 0x1f != 0x04 {
        return Err("contenuto firmato non è un OCTET STRING".into());
    }
    if !t.costruito {
        return Ok(t.valore.to_vec());
    }
    let mut out = Vec::new();
    for f in figli(t.valore, prof)? {
        out.extend(octet_string(&f, prof + 1)?);
    }
    Ok(out)
}

fn estrai_der(buf: &[u8]) -> Result<Vec<u8>, String> {
    let ci = leggi_tlv(buf, 0)?;
    if ci.tag != 0x30 {
        return Err("non è una busta CMS".into());
    }
    let ci_figli = figli(ci.valore, 0)?;
    let oid = ci_figli.first().ok_or("busta CMS vuota")?;
    if oid.tag != 0x06 || oid.valore != OID_SIGNED_DATA {
        return Err("busta CMS non di tipo SignedData".into());
    }
    let esplicito = ci_figli.get(1).filter(|t| t.tag == 0xa0).ok_or("SignedData mancante")?;
    let sd = figli(esplicito.valore, 1)?.into_iter().next().filter(|t| t.tag == 0x30).ok_or("SignedData non valido")?;
    // SignedData: version, digestAlgorithms, encapContentInfo, ...
    let sd_figli = figli(sd.valore, 2)?;
    let eci = sd_figli.get(2).filter(|t| t.tag == 0x30).ok_or("encapContentInfo mancante")?;
    let eci_figli = figli(eci.valore, 3)?;
    let contenuto = eci_figli
        .get(1)
        .filter(|t| t.tag == 0xa0)
        .ok_or("firma staccata: il file .p7m non contiene la fattura")?;
    let os = figli(contenuto.valore, 4)?.into_iter().next().ok_or("contenuto firmato vuoto")?;
    octet_string(&os, 5)
}

/// Estrae il documento firmato da un `.p7m` binario o in base64.
pub fn estrai(dati: &[u8]) -> Result<Vec<u8>, String> {
    let inizio = dati.iter().position(|b| !b.is_ascii_whitespace()).unwrap_or(dati.len());
    if dati.get(inizio) == Some(&0x30) {
        return estrai_der(&dati[inizio..]);
    }
    let testo: Vec<u8> = dati.iter().copied().filter(|b| !b.is_ascii_whitespace()).collect();
    let testo = String::from_utf8_lossy(&testo);
    // Intestazioni PEM ("-----BEGIN PKCS7-----") se presenti.
    let corpo: String = testo
        .split("-----")
        .filter(|p| !p.starts_with("BEGIN") && !p.starts_with("END"))
        .collect();
    // Padding "=" facoltativo: alcuni software lo omettono.
    let motore = base64::engine::GeneralPurpose::new(
        &base64::alphabet::STANDARD,
        base64::engine::GeneralPurposeConfig::new().with_decode_padding_mode(base64::engine::DecodePaddingMode::Indifferent),
    );
    let der = motore
        .decode(corpo.as_bytes())
        .map_err(|_| "file .p7m non leggibile (né binario né base64)".to_string())?;
    estrai_der(&der)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Busta SignedData minima con contenuto `dentro` (DER, lunghezze definite).
    fn busta_der(dentro: &[u8]) -> Vec<u8> {
        fn tlv(tag: u8, v: &[u8]) -> Vec<u8> {
            let mut out = vec![tag];
            if v.len() < 0x80 {
                out.push(v.len() as u8);
            } else {
                out.extend([0x82, (v.len() >> 8) as u8, v.len() as u8]);
            }
            out.extend(v);
            out
        }
        let oid_data = tlv(0x06, &[0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x01]);
        let eci = tlv(0x30, &[oid_data, tlv(0xa0, &tlv(0x04, dentro))].concat());
        let sd = tlv(0x30, &[tlv(0x02, &[1]), tlv(0x31, &[]), eci, tlv(0x31, &[])].concat());
        tlv(0x30, &[tlv(0x06, OID_SIGNED_DATA), tlv(0xa0, &sd)].concat())
    }

    #[test]
    fn estrae_da_der_e_da_base64() {
        let xml = b"<FatturaElettronica>ciao</FatturaElettronica>".repeat(10);
        let der = busta_der(&xml);
        assert_eq!(estrai(&der).unwrap(), xml);
        let b64 = base64::engine::general_purpose::STANDARD.encode(&der);
        // base64 a righe da 64 come lo producono molti software di firma
        let a_righe: String = b64.as_bytes().chunks(64).map(|c| format!("{}\r\n", String::from_utf8_lossy(c))).collect();
        assert_eq!(estrai(a_righe.as_bytes()).unwrap(), xml);
        // Senza padding finale e DER preceduto da spazi.
        assert_eq!(estrai(b64.trim_end_matches('=').as_bytes()).unwrap(), xml);
        assert_eq!(estrai(&[b"\r\n ".as_slice(), &der].concat()).unwrap(), xml);
    }

    #[test]
    fn rifiuta_file_non_cms_o_troncati() {
        assert!(estrai(b"<FatturaElettronica/>").is_err());
        let der = busta_der(b"<x/>");
        assert!(estrai(&der[..der.len() - 3]).is_err());
        assert!(estrai(&[]).is_err());
    }

    /// File veri prodotti da OpenSSL: `-stream` genera BER con lunghezze
    /// indefinite e OCTET STRING a pezzi, come molti software di firma italiani.
    #[test]
    fn estrae_file_firmati_veri() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/p7m");
        let atteso = std::fs::read(dir.join("fattura.xml")).unwrap();
        for nome in ["fattura_der.xml.p7m", "fattura_ber.xml.p7m", "fattura_base64.xml.p7m"] {
            let dati = std::fs::read(dir.join(nome)).unwrap();
            assert_eq!(estrai(&dati).unwrap(), atteso, "{nome}");
        }
    }
}
