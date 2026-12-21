/**
 * La PROVA ONLINE non deve portare fuori ciò che si scrive. La CSP ferma le chiamate di
 * rete ma non l'apertura di nuove schede (WhatsApp, Gmail con il testo nell'indirizzo) né
 * i link diretti ai file del motore: li si ferma qui. I link veri della pagina, quelli su
 * cui clicca la persona, restano liberi.
 */
import { avvisaSpenta } from './barra';
import { NonDisponibileInProva } from './dati';

/** Indirizzi che la prova può aprire da sola: schede vuote (stampe), PDF e file dell'app. */
function consentito(indirizzo: string): boolean {
  if (!indirizzo || /^(blob:|data:|about:)/.test(indirizzo)) return true;
  const url = new URL(indirizzo, document.baseURI);
  return url.origin === location.origin && !url.pathname.startsWith('/api/');
}

const spenta = () => avvisaSpenta(new NonDisponibileInProva().message);

export function chiudiUscite(): void {
  const apri = window.open.bind(window);
  window.open = (url, target, features) => {
    // La segnalazione di un problema apre la posta di chi scrive: è lui a decidere se spedire.
    const indirizzo = String(url ?? '');
    if (consentito(indirizzo) || indirizzo.startsWith('mailto:')) return apri(url, target, features);
    spenta();
    return null;
  };

  const clic = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (consentito(this.href)) clic.call(this);
    else spenta();
  };
}
