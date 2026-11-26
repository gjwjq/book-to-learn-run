'use strict';
const form = document.getElementById('book-form');
const status = document.getElementById('competition-status');
const catalog = document.getElementById('competition-books');
const refresh = document.getElementById('refresh');
let busy = false;

async function callCatalog(method = 'GET', book) {
  const response = await fetch('/api/competition-books', {
    method,
    headers: method === 'GET' ? {} : {
      'Content-Type': 'application/json',
      'X-Library-Role': 'visitor',
    },
    ...(book ? { body: JSON.stringify(book) } : {}),
    signal: AbortSignal.timeout(8000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || '요청을 처리하지 못했습니다.');
  return result;
}
function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}
async function loadCatalog() {
  refresh.disabled = true;
  try {
    const result = await callCatalog();
    catalog.replaceChildren();
    for (const book of result.books) {
      const card = element('article', '');
      card.className = 'competition-book';
      const button = element('button', '수정 요청');
      button.type = 'button';
      button.className = 'button button-secondary';
      button.addEventListener('click', () => {
        for (const field of ['id', 'title', 'author', 'description']) form.elements[field].value = book[field];
        document.getElementById('editor-title').textContent = '도서 수정';
        form.elements.title.focus();
      });
      card.append(element('h3', book.title), element('p', book.author),
        element('p', book.description), element('small', `ID: ${book.id}`), button);
      catalog.append(card);
    }
    status.textContent = `${result.books.length}권 · 일반 방문자의 저장 요청에는 관리자 권한이 필요합니다.`;
  } catch (error) {
    status.textContent = error.name === 'TimeoutError' ? '응답이 지연됩니다. 잠시 후 다시 시도하세요.' : error.message;
  } finally { refresh.disabled = false; }
}
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  busy = true;
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    const book = Object.fromEntries(new FormData(form));
    await callCatalog(book.id ? 'PATCH' : 'POST', book);
    form.reset();
    form.elements.id.value = '';
    document.getElementById('editor-title').textContent = '도서 등록';
    await loadCatalog();
  } catch (error) { status.textContent = error.message; }
  finally { busy = false; submit.disabled = false; }
});
document.getElementById('clear-editor').addEventListener('click', () => {
  form.reset();
  form.elements.id.value = '';
  document.getElementById('editor-title').textContent = '도서 등록';
});
refresh.addEventListener('click', loadCatalog);
loadCatalog();
