// Drive the visible listbox, including items portalled outside the dialog.
export async function choose(trigger, choice) {
  const page = trigger.page()
  await trigger.click()
  const rows = page.locator('.picker-list:visible [role="option"]')
  const option =
    typeof choice === 'string'
      ? page.locator('.picker-list:visible .picker-item[data-value="' + choice + '"]')
      : choice.label
        ? rows.filter({ hasText: choice.label })
        : rows.nth(choice.index)
  await option.click()
  await page.locator('.picker-list:visible').first().waitFor({ state: 'hidden' })
}
