/* global browser, parseRemovalList, currentBookmark, removeSelected */
const $ = id => document.getElementById(id);
let candidates = [];
let busy = false;
function updateButton() { $('remove').disabled = busy || !document.querySelector('#list input:checked'); }
$('file').addEventListener('change', async () => {
  candidates = []; $('list').replaceChildren(); $('result').textContent = ''; updateButton();
  const file = $('file').files[0];
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) { $('status').textContent = 'Файлът е твърде голям.'; return; }
  try {
    const items = parseRemovalList(await file.text());
    for (const item of items) {
      const node = await currentBookmark(browser, item);
      const row = document.createElement('div'); row.className = 'entry';
      const label = document.createElement('label');
      const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.disabled = !node;
      checkbox.addEventListener('change', updateButton);
      label.append(checkbox, document.createTextNode(node ? ` ${node.title || item.title}` : ` ${item.title} — липсва или URL е променен`));
      const detail = document.createElement('small'); detail.textContent = `${item.url} · ${item.reason}`;
      row.append(label, detail); $('list').append(row);
      candidates.push({ item, checkbox, row });
    }
    $('status').textContent = `${items.length} записа. Избери отделно bookmark-ите за премахване; нищо не е избрано предварително.`;
  } catch (error) { $('status').textContent = `Грешка: ${error.message}`; }
});
$('remove').addEventListener('click', async () => {
  if (busy) return;
  const selected = candidates.filter(candidate => candidate.checkbox.checked && !candidate.checkbox.disabled);
  if (!selected.length || !confirm(`Премахване на ${selected.length} избрани bookmark-а от този Firefox профил? Действието може да се синхронизира. Архивните снимки остават.`)) return;
  busy = true; $('file').disabled = true; updateButton();
  const results = await removeSelected(browser, selected.map(candidate => candidate.item));
  for (let i = 0; i < results.length; i++) {
    selected[i].checkbox.checked = false; selected[i].checkbox.disabled = true;
    const message = document.createElement('small');
    message.textContent = ({ removed: 'Премахнат от Firefox.', changed_or_missing: 'Пропуснат: липсва или URL е променен.', failed: 'Грешка при премахване.' })[results[i].result];
    selected[i].row.append(message);
  }
  $('result').textContent = `Премахнати: ${results.filter(r => r.result === 'removed').length}; пропуснати или неуспешни: ${results.filter(r => r.result !== 'removed').length}. Галерията не се обновява автоматично за тези премахвания.`;
  busy = false; $('file').disabled = false; updateButton();
});
