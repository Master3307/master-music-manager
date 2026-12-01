// For the error pages the server draws (see server/src/lib/errorPage.js): Back and Reload need a little script.
document.documentElement.classList.add('has-js');
for (const el of document.querySelectorAll('[data-act]')) {
  el.addEventListener('click', (e) => {
    e.preventDefault();
    if (el.dataset.act === 'back') history.length > 1 ? history.back() : (location.href = '/');
    else location.reload();
  });
}
