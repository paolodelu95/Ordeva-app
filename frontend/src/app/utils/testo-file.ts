/** CSV/TSV/TXT: vanno decodificati come testo, xlsx in modalità array li leggerebbe come Latin-1. */
export function isFileTesto(nome: string, tipo: string): boolean {
  return /\.(csv|tsv|txt)$/i.test(nome) || tipo.startsWith('text/');
}

/** UTF-8 se valido (BOM tolto), altrimenti Windows-1252, come salva Excel in italiano. */
export function decodificaTesto(data: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return new TextDecoder('windows-1252').decode(data);
  }
}
