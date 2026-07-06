/**
 * Accessibility helpers built on @axe-core/playwright.
 *
 * We assert there are **no serious or critical** WCAG 2.1 A/AA violations on the
 * core screens, in both the light and the dark theme. Theme is forced via
 * localStorage (next-themes' `class` strategy reads the `theme` key) plus the
 * matching `prefers-color-scheme` emulation, so the assertion is deterministic
 * rather than dependent on the runner's OS preference.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

export type Theme = "light" | "dark";

/** Force a theme before the app scripts run, then reload so it takes effect. */
export async function applyTheme(page: Page, theme: Theme): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await page.addInitScript((value) => {
    try {
      window.localStorage.setItem("theme", value);
    } catch {
      // storage may be unavailable; the media emulation still drives the theme
    }
  }, theme);
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${theme}\\b`));
}

/**
 * Run axe on the current page and assert no serious/critical violations.
 * `label` is only used to make failures readable.
 */
export async function expectNoA11yViolations(
  page: Page,
  label: string,
): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();

  const blocking = results.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical",
  );

  for (const v of blocking) {
    console.log(
      `A11Y ${label} :: [${v.impact}] ${v.id} — ${v.nodes.length} node(s): ${v.nodes
        .map((n) => n.target.join(" "))
        .join(" | ")}`,
    );
  }

  const summary = blocking
    .map(
      (v) =>
        `  • [${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} node(s))\n` +
        v.nodes
          .slice(0, 3)
          .map((n) => `      ${n.target.join(" ")}`)
          .join("\n"),
    )
    .join("\n");

  expect(
    blocking,
    `${label}: serious/critical a11y violations:\n${summary}`,
  ).toEqual([]);
}
