"use strict";

window.initMonthlyRecommendationsAdmin = async function initMonthlyRecommendationsAdmin() {
  const panel = document.getElementById("monthly-recommendations-admin");
  if (!panel || panel.dataset.ready || !isAdminUser()) return;
  panel.dataset.ready = "true";

  const limit = 6;
  const searchLimit = 8;
  const query = document.getElementById("monthly-admin-query");
  const resultsLabel = document.getElementById("monthly-admin-results-label");
  const results = document.getElementById("monthly-admin-results");
  const selection = document.getElementById("monthly-admin-selection");
  const count = document.getElementById("monthly-admin-count");
  const retry = document.getElementById("monthly-admin-retry");
  const reset = document.getElementById("monthly-admin-reset");
  const save = document.getElementById("monthly-admin-save");
  const message = document.getElementById("monthly-admin-message");

  let savedIds = [];
  let draftIds = null;
  let loaded = false;
  let busy = false;

  function setMessage(text, success = false) {
    message.textContent = text;
    message.classList.toggle("success", success);
  }

  function describeError(error, fallback) {
    if (/^(42P01|42883|PGRST202|PGRST205)$/.test(error?.code)) {
      return "추천도서 기능을 사용하려면 Supabase에 최신 마이그레이션을 적용해 주세요.";
    }
    return getFriendlyServiceError(error, fallback);
  }

  function selectedBookIds(books) {
    return draftIds ?? resolveDefaultMonthlyRecommendations(books).map((book) => book.id);
  }

  function normalizeQuery(value) {
    return String(value ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("ko-KR");
  }

  function bookRow(book, actions, position = "") {
    return `<li>
      <div><strong>${position}${escapeHTML(book.title)}</strong>${book.author ? `<small>${escapeHTML(book.author)}${book.publisher ? ` · ${escapeHTML(book.publisher)}` : ""}</small>` : ""}</div>
      <div class="admin-row-actions">${actions}</div>
    </li>`;
  }

  function bookAction(book, action, text, disabled = false) {
    return `<button type="button" data-monthly-action="${action}" data-monthly-id="${escapeHTML(book.id)}"
      aria-label="${escapeHTML(book.title)} ${text}" ${disabled ? "disabled" : ""}>${text}</button>`;
  }

  function renderResults(books, ids) {
    const search = normalizeQuery(query.value);
    if (!loaded || !search) {
      results.innerHTML = "";
      resultsLabel.textContent = "";
      return;
    }

    const matches = books.filter((book) =>
      [book.title, book.author].some((value) => normalizeQuery(value).includes(search))
    );
    const resultCount = matches.length;
    if (!resultCount) {
      results.innerHTML = "";
      resultsLabel.textContent = "검색 조건과 일치하는 도서가 없습니다.";
      return;
    }

    resultsLabel.textContent = resultCount > searchLimit
      ? `검색 결과 ${resultCount}권 중 ${searchLimit}권 표시`
      : `검색 결과 ${resultCount}권`;
    results.innerHTML = matches.slice(0, searchLimit).map((book) => {
      const alreadySelected = ids.includes(book.id);
      const text = alreadySelected ? "추가됨" : "추가";
      return bookRow(book, bookAction(book, "add", text, busy || alreadySelected || ids.length >= limit));
    }).join("");
  }

  function render() {
    const books = getBooks();
    const ids = selectedBookIds(books);
    const pending = draftIds ?? [];
    const hasChanges = pending.length !== savedIds.length || pending.some((id, index) => id !== savedIds[index]);
    panel.setAttribute("aria-busy", String(busy));
    query.disabled = !loaded || busy;
    retry.hidden = loaded || busy;
    reset.disabled = !loaded || busy || draftIds === null;
    save.disabled = !loaded || busy || !hasChanges;
    count.textContent = loaded ? `${draftIds === null ? "기본 목록 · " : ""}${ids.length} / ${limit}권` : "";
    selection.innerHTML = "";
    if (loaded) {
      selection.innerHTML = ids.map((id, index) => {
        const book = books.find((candidate) => candidate.id === id) ?? { id, title: "등록 목록에서 사라진 도서" };
        const actions = [
          bookAction(book, "up", "위로", busy || index === 0),
          bookAction(book, "down", "아래로", busy || index === ids.length - 1),
          bookAction(book, "remove", "제외", busy || ids.length === 1),
        ].join("");
        return bookRow(book, actions, `${index + 1}. `);
      }).join("") || '<li>선택된 추천도서가 없습니다.</li>';
    }
    renderResults(books, ids);
  }

  async function loadRecommendations() {
    busy = true;
    setMessage("추천도서를 불러오는 중입니다.");
    render();
    try {
      const { data, error } = await window.btlrSupabase
        .from("monthly_recommendations")
        .select("position, book_id")
        .order("position");
      if (error) throw error;
      savedIds = (data ?? []).map((row) => row.book_id);
      draftIds = savedIds.length ? [...savedIds] : null;
      loaded = true;
      setMessage("");
    } catch (error) {
      setMessage(describeError(error, "추천도서를 불러오지 못했습니다."));
    } finally {
      busy = false;
      render();
    }
  }

  async function saveRecommendations() {
    if (!loaded || busy || save.disabled) return;
    const ids = draftIds ?? [];
    busy = true;
    setMessage("추천도서를 저장하는 중입니다.");
    render();
    try {
      const { error } = await window.btlrSupabase.rpc("set_monthly_recommendations", { p_book_ids: ids });
      if (error) throw error;
      savedIds = [...ids];
      setMessage("추천도서를 저장했습니다. 홈에서 변경된 순서로 표시됩니다.", true);
    } catch (error) {
      setMessage(describeError(error, "추천도서를 저장하지 못했습니다."));
    } finally {
      busy = false;
      render();
    }
  }

  function handleBookAction(event) {
    const button = event.target.closest("[data-monthly-action]");
    if (!button || button.disabled || !loaded || busy) return;
    const { monthlyAction: action, monthlyId: id } = button.dataset;
    const books = getBooks();
    const ids = [...selectedBookIds(books)];
    const index = ids.indexOf(id);
    if (action === "add") {
      if (ids.length >= limit || index !== -1 || !books.some((book) => book.id === id)) return;
      ids.push(id);
    } else if (action === "remove") {
      if (index === -1 || ids.length === 1) return;
      ids.splice(index, 1);
    } else {
      const nextIndex = action === "up" ? index - 1 : index + 1;
      if (index === -1 || nextIndex < 0 || nextIndex >= ids.length) return;
      [ids[index], ids[nextIndex]] = [ids[nextIndex], ids[index]];
    }

    draftIds = ids;
    setMessage("");
    render();
    const rowId = action === "remove" ? ids[Math.min(index, ids.length - 1)] : id;
    const rowButtons = [...selection.querySelectorAll("[data-monthly-id]:not(:disabled)")]
      .filter((item) => item.dataset.monthlyId === rowId);
    const focus = action === "add" ? query
      : rowButtons.find((item) => item.dataset.monthlyAction === action) ?? rowButtons[0] ?? query;
    focus.focus();
  }

  panel.addEventListener("click", handleBookAction);
  query.addEventListener("input", () => {
    const books = getBooks();
    renderResults(books, selectedBookIds(books));
  });
  retry.addEventListener("click", loadRecommendations);
  reset.addEventListener("click", () => {
    if (!loaded || busy) return;
    draftIds = null;
    setMessage("");
    render();
    (save.disabled ? query : save).focus();
  });
  save.addEventListener("click", saveRecommendations);
  await loadRecommendations();
};
