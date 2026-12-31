/* nav.js — on phones the menu is one swipeable row; this scrolls the current
   page's link into view so visitors can see where they are. */
(function () {
  var nav = document.querySelector('nav.primary');
  var cur = nav && nav.querySelector('a[aria-current="page"]');
  if (!nav || !cur || nav.scrollWidth <= nav.clientWidth) return;
  nav.scrollLeft = Math.max(0, cur.offsetLeft - nav.clientWidth / 2 + cur.offsetWidth / 2);
})();

/* Footer year: moves "© <year>" forward each New Year without editing every page.
   It never goes below the year written in the page. */
(function () {
  var y = new Date().getFullYear();
  document.querySelectorAll('[data-year]').forEach(function (el) { if (y > Number(el.textContent)) el.textContent = y; });
})();

/* Links to other websites open in a new tab, so this site stays open behind
   them. Links within this site, and email links, open as usual. */
(function () {
  document.querySelectorAll('a[href]').forEach(function (a) {
    var url;
    try { url = new URL(a.getAttribute('href'), location.href); } catch (e) { return; }
    if (!/^https?:$/.test(url.protocol) || url.host === location.host || a.hasAttribute('download')) return;
    a.target = '_blank';
    var rel = (a.getAttribute('rel') || '').split(/\s+/).filter(Boolean);
    if (rel.indexOf('noopener') < 0) rel.push('noopener');
    a.setAttribute('rel', rel.join(' '));
  });
})();
