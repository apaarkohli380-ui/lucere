// Light / dark mode switch. Remembers the choice in this browser.
(function () {
  function current() { return document.documentElement.dataset.theme === "dark" ? "dark" : "light"; }
  function flip() {
    var next = current() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("lucere-theme", next); } catch (e) { /* private mode: fine */ }
  }
  document.addEventListener("click", function (e) {
    var btn = e.target.closest && e.target.closest(".theme-toggle");
    if (btn) flip();
  });
})();
