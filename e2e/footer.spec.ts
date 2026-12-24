import { expect, test } from '@playwright/test'

/* Footer (T-203): GPL-3.0 notice, link to this repository's source, link to the Stockfish licence. */
test('footer shows the GPL-3.0 notice with source and Stockfish licence links', async ({ page }) => {
  await page.goto('/')
  const footer = page.getByTestId('site-footer')
  await expect(footer).toBeVisible()
  await expect(footer).toContainText('GNU General Public License version 3 (GPL-3.0)')
  const source = footer.getByRole('link', { name: 'Source code' })
  await expect(source).toHaveAttribute('href', 'https://github.com/Payapulli/gambit-grounds')
  const licence = footer.getByRole('link', { name: /Stockfish licence/ })
  await expect(licence).toHaveAttribute(
    'href',
    'https://github.com/official-stockfish/Stockfish/blob/master/Copying.txt',
  )
})
