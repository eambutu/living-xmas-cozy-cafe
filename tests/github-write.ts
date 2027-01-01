import { expect, type Page } from "@playwright/test";

export async function confirmGitHubPost(page: Page, text?: string) {
  const sheet = page.getByRole("alertdialog", { name: "Confirm GitHub post" });
  await expect(sheet).toBeVisible();
  if (text !== undefined) await expect(sheet.getByTestId("github-write-text")).toHaveText(text);
  await sheet.getByRole("button", { name: "Post to GitHub" }).click();
  await expect(sheet).toBeHidden();
}
