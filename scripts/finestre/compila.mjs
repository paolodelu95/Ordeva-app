/** Compila e salva le finestre dei documenti come farebbe una persona: tastiera e clic. */

/** Rotta → nome del pulsante che apre un documento nuovo. */
export const DOCUMENTI = {
  preventivi: /Nuovo preventivo/, ordini: /Nuovo ordine/, ddt: /Nuovo/, fatture: /Nuova fattura/, 'note-credito': /Nuova nota/,
};

/** Il campo del cliente ha già il fuoco (documento nuovo) oppure ci si è appena cliccato. */
export async function scegliCliente(pagina, nome) {
  await pagina.keyboard.type(nome);
  await pagina.waitForTimeout(400);
  await pagina.keyboard.press('ArrowDown');
  await pagina.keyboard.press('Enter');
  await pagina.waitForTimeout(700);
}

export async function scriviRighe(pagina, codici) {
  for (const [i, codice] of codici.entries()) {
    if (i) await pagina.locator('.pagina-documento .add-riga-btn').click();
    await pagina.waitForTimeout(300);
    await pagina.locator('.pagina-documento .riga-codice').nth(i).click();
    await pagina.keyboard.type(codice);
    await pagina.keyboard.press('Enter');
    await pagina.waitForTimeout(400);
  }
}

export async function salva(pagina) {
  await pagina.getByRole('button', { name: 'Salva', exact: true }).last().click();
  await pagina.waitForTimeout(700);
  // Il DDT chiede conferma se mancano colli e peso, che sono facoltativi.
  const conferma = pagina.getByRole('button', { name: 'Salva così' });
  if (await conferma.count()) await conferma.click();
  await pagina.waitForTimeout(700);
}
