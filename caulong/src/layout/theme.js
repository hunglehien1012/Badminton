// ─── THEME (light / dark) ─────────────────────────────────────────
// The choice is kept on this device in hl_theme. A small inline script in
// index.html applies it before the first paint; the colours are in styles.css.
function currentTheme() {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}
function toggleTheme() {
  const next = currentTheme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  ss("hl_theme", next);
  renderThemeToggles();
}
function renderThemeToggles() {
  const label = currentTheme() === "dark" ? "☀️ Light" : "🌙 Dark";
  document.querySelectorAll(".theme-toggle").forEach((el) => {
    el.textContent = label;
    el.title = "Switch between light and dark";
  });
}
renderThemeToggles();
