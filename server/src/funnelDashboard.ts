/** Страница дашборда воронки. Данные берутся из /admin/funnel; токен админа вводится вручную и не сохраняется. */
export const FUNNEL_DASHBOARD_HTML = `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Воронка новичка — Бухта</title>
<style>
  body { font: 15px/1.4 system-ui, sans-serif; margin: 24px; color: #1d2b36; background: #f6f8fa; }
  h1 { font-size: 20px; margin: 0 0 16px; }
  h2 { font-size: 16px; margin: 28px 0 12px; }
  .controls { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 16px; }
  input, select, button { font: inherit; padding: 6px 10px; border: 1px solid #b9c4cf; border-radius: 6px; background: #fff; }
  button { cursor: pointer; background: #1f6feb; color: #fff; border-color: #1f6feb; }
  .meta { color: #55646f; margin-bottom: 12px; }
  table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #d8dee4; }
  th, td { padding: 8px 12px; text-align: left; border-bottom: 1px solid #eaeef2; }
  th { font-weight: 600; background: #f0f3f6; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  .bar { height: 10px; background: #d8e6fb; border-radius: 5px; overflow: hidden; min-width: 120px; }
  .bar > span { display: block; height: 100%; background: #1f6feb; }
  .error { color: #b42318; margin-top: 12px; }
</style>
</head>
<body>
<h1>Воронка новичка</h1>
<div class="controls">
  <input id="token" type="password" placeholder="Токен администратора" autocomplete="off" size="40">
  <select id="days">
    <option value="7">7 дней</option>
    <option value="30" selected>30 дней</option>
    <option value="90">90 дней</option>
  </select>
  <button id="load" type="button">Обновить</button>
</div>
<div class="meta" id="meta">Введите токен и нажмите «Обновить».</div>
<table>
  <thead>
    <tr><th>Шаг</th><th class="num">Игроков</th><th class="num">От предыдущего</th><th class="num">От регистрации</th><th>Доля</th></tr>
  </thead>
  <tbody id="rows"></tbody>
</table>
<h2>Туториал-капитан: до какого шага доходят новички</h2>
<table>
  <thead>
    <tr><th>Шаг</th><th class="num">Игроков</th><th class="num">От предыдущего</th><th class="num">От регистрации</th><th>Доля</th></tr>
  </thead>
  <tbody id="tutorialRows"></tbody>
</table>
<div class="error" id="error"></div>
<script>
(function () {
  var LABELS = {
    registered: "Регистрация",
    island_chosen: "Выбран остров",
    first_building: "Первая постройка",
    first_ship: "Первый корабль",
    contract_completed: "Первый контракт выполнен",
    returned_next_day: "Вернулся в другой день",
    tutorial_choose_island: "Туториал: остров выбран",
    tutorial_build_townhall: "Туториал: ратуша",
    tutorial_build_warehouse: "Туториал: склад",
    tutorial_build_shipyard: "Туториал: верфь",
    tutorial_build_ship: "Туториал: корабль",
    tutorial_claim_contract: "Туториал: награда получена"
  };
  function pct(v) { return v === null ? "—" : (v * 100).toFixed(1) + "%"; }
  function renderRows(report, tbodyId) {
    var tbody = document.getElementById(tbodyId);
    tbody.innerHTML = "";
    report.funnel.forEach(function (row) {
      var tr = document.createElement("tr");
      var width = Math.max(0, Math.min(100, row.fromStart * 100));
      tr.innerHTML =
        "<td></td><td class='num'>" + row.users + "</td><td class='num'>" + pct(row.fromPrevious) +
        "</td><td class='num'>" + pct(row.fromStart) + "</td><td><div class='bar'><span style='width:" +
        width.toFixed(1) + "%'></span></div></td>";
      tr.firstChild.textContent = LABELS[row.step] || row.step;
      tbody.appendChild(tr);
    });
  }
  function load() {
    var token = document.getElementById("token").value.trim();
    var days = document.getElementById("days").value;
    var errorEl = document.getElementById("error");
    errorEl.textContent = "";
    if (!token) { errorEl.textContent = "Нужен токен администратора."; return; }
    function ask(path) {
      return fetch(path + "?days=" + encodeURIComponent(days), {
        headers: { authorization: "Bearer " + token }
      }).then(function (res) {
        if (res.status === 401) throw new Error("Токен не подошёл (401).");
        if (!res.ok) throw new Error("Ошибка сервера: " + res.status);
        return res.json();
      });
    }
    // Обе воронки считаются по одной когорте, поэтому грузим их вместе.
    Promise.all([ask("/admin/funnel"), ask("/admin/tutorial-funnel")]).then(function (reports) {
      var report = reports[0];
      document.getElementById("meta").textContent =
        "Когорта: " + report.cohortSize + " регистраций, период " + report.from + " — " + report.to;
      renderRows(report, "rows");
      renderRows(reports[1], "tutorialRows");
    }).catch(function (err) {
      errorEl.textContent = err.message;
    });
  }
  document.getElementById("load").addEventListener("click", load);
  document.getElementById("token").addEventListener("keydown", function (e) { if (e.key === "Enter") load(); });
})();
</script>
</body>
</html>
`;
