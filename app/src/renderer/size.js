const menu = document.getElementById("menu");
const slider = document.getElementById("size");
const percent = document.getElementById("percent");
const reset = document.getElementById("reset");
const pages = [...document.querySelectorAll("[data-page]")];
const pageLinks = [...document.querySelectorAll("[data-open-page]")];
let activePage = "home";
let defaultPercent;
let pending = 0;
let sentPercent = null;
function commitSize() {
  const value = Number(slider.value);
  if (sentPercent !== value) window.sizeAPI.set(value);
  sentPercent = value;
}

function showPage(name) {
  const page = pages.find((item) => item.dataset.page === name);
  if (!page) return;
  const previous = activePage;
  activePage = name;
  for (const item of pages) item.hidden = item !== page;
  window.scrollTo(0, 0);
  const focus = name === "home"
    ? pageLinks.find((button) => button.dataset.openPage === previous)
    : page.querySelector("[data-open-page='home']");
  focus?.focus({ preventScroll: true });
}

for (const button of pageLinks) {
  button.addEventListener("click", () => showPage(button.dataset.openPage));
}
const startPage = new URLSearchParams(window.location.search).get("page");
if (startPage === "settings") showPage(startPage);
new ResizeObserver(() => window.sizeAPI.measure(menu.getBoundingClientRect().height)).observe(menu);

function apply() {
  percent.value = `${slider.value}%`;
  if (pending) return;
  pending = requestAnimationFrame(() => {
    pending = 0;
    commitSize();
  });
}
slider.addEventListener("input", apply);
slider.addEventListener("change", commitSize);
reset.addEventListener("click", () => { slider.value = defaultPercent; apply(); });
window.sizeAPI.get().then(({ current, defaultPercent: defaultSize }) => {
  defaultPercent = defaultSize;
  slider.value = current;
  percent.value = `${current}%`;
  slider.disabled = false;
  reset.disabled = false;
});
document.querySelectorAll("[data-action]").forEach((button) => {
  button.addEventListener("click", () => window.sizeAPI.action(button.dataset.action));
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  event.preventDefault();
  if (activePage === "home") window.sizeAPI.action("close");
  else showPage("home");
});
const toggles = document.querySelectorAll("[data-setting]");
toggles.forEach(input => {
  input.addEventListener("change", () => window.sizeAPI.setting(input.dataset.setting, input.checked));
});
function syncMenu(settings) {
  toggles.forEach((input) => {
    if (input.dataset.setting === "musicAuto") input.disabled = !settings.musicSupported;
    input.checked = !!settings[input.dataset.setting];
  });
  const { state, busy } = settings;
  if (!state) return;
  const rules = window.petBehavior;
  document.querySelectorAll("[data-action]").forEach(button => {
    const action = button.dataset.action;
    if (["home", "hide", "quit", "listen"].includes(action)) return;
    const target = rules.actionState(state.startsWith("headphone_") ? "idle" : state, action);
    button.disabled = busy || !target || target === state;
    if (action === "sleep") button.textContent = rules.isSleeping(state) ? "唤醒" : "睡觉";
  });
}
window.sizeAPI.onSync?.(syncMenu);
window.sizeAPI.settings().then(syncMenu);
