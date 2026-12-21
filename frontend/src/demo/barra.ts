/** La barra in cima alla PROVA ONLINE (markup in src/index.demo.html). */

let ripristino: ReturnType<typeof setTimeout> | undefined;

/**
 * Il motivo lo dice la barra in cima: diverse schermate, quando una chiamata fallisce,
 * mostrano un errore loro ("Riprova") che qui sarebbe fuorviante.
 */
export function avvisaSpenta(messaggio: string): void {
  const barra = document.querySelector<HTMLElement>('.prova-barra');
  const avviso = document.getElementById('prova-avviso');
  if (!barra || !avviso) return;
  avviso.textContent = messaggio;
  barra.classList.add('prova-spenta');
  clearTimeout(ripristino);
  ripristino = setTimeout(() => {
    barra.classList.remove('prova-spenta');
    avviso.textContent = '';
  }, 7000);
}
