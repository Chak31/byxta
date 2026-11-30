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
  .cards { display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
  .card { background: #fff; border: 1px solid #d8dee4; border-radius: 8px; padding: 10px 14px; min-width: 150px; }
  .card b { display: block; font-size: 22px; line-height: 1.2; font-variant-numeric: tabular-nums; }
  .card span { color: #55646f; font-size: 13px; }
  .report { background: #fff; border: 1px solid #d8dee4; border-radius: 8px; padding: 10px 14px; margin-bottom: 8px; }
  .report__head { color: #55646f; font-size: 12.5px; margin-bottom: 4px; }
  .report__text { white-space: pre-wrap; }
  .empty { color: #55646f; }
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
<h2>Ответы и жалобы (обратная связь теста)</h2>
<div class="cards" id="fbCards"></div>
<table>
  <thead>
    <tr><th>Опрос</th><th class="num">Ответов</th><th class="num">Средняя оценка</th><th class="num">С текстом</th><th>Распределение вариантов</th></tr>
  </thead>
  <tbody id="fbRows"></tbody>
</table>
<h2>Последние жалобы</h2>
<div id="fbReports"></div>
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
  var SURVEY_LABELS = {
    survey_first_session: "После первого сеанса",
    survey_day3: "На третий день"
  };
  var PROBLEM_LABELS = {
    bug: "ошибка",
    lag: "тормозит",
    cant_proceed: "не могу продолжить",
    unclear: "непонятно",
    other: "другое",
    unspecified: "без выбора"
  };
  function card(value, label) {
    return "<div class='card'><b>" + value + "</b><span>" + label + "</span></div>";
  }
  function renderFeedback(fb) {
    var surveys = fb.surveys || [];
    var answered = surveys.reduce(function (sum, s) { return sum + s.answers; }, 0);
    var stars = surveys.filter(function (s) { return s.averageStars !== null; });
    var average = stars.length
      ? (stars.reduce(function (sum, s) { return sum + s.averageStars; }, 0) / stars.length).toFixed(2)
      : "—";
    document.getElementById("fbCards").innerHTML =
      card(answered, "ответов на опросы") +
      card(average, "средняя оценка") +
      card(fb.reports.count, "жалоб") +
      (fb.answerLag.averageDays === null ? "" : card(fb.answerLag.averageDays, "дней до ответа"));

    var tbody = document.getElementById("fbRows");
    tbody.innerHTML = "";
    surveys.forEach(function (survey) {
      var tr = document.createElement("tr");
      var choiceText = Object.keys(survey.choices).map(function (key) {
        return survey.choices[key].map(function (o) { return o.value + ": " + o.count; }).join(", ");
      }).join(" | ");
      var scaleText = Object.keys(survey.scales).map(function (key) {
        return key + ": " + (survey.scales[key] === null ? "—" : survey.scales[key]);
      }).join(", ");
      tr.innerHTML = "<td></td><td class='num'>" + survey.answers + "</td><td class='num'>" +
        (survey.averageStars === null ? "—" : survey.averageStars) + "</td><td class='num'>" +
        (survey.commentRate * 100).toFixed(0) + "%</td><td></td>";
      tr.firstChild.textContent = SURVEY_LABELS[survey.kind] || survey.kind;
      tr.lastChild.textContent = [choiceText, scaleText].filter(Boolean).join(" | ") || "—";
      tbody.appendChild(tr);
    });

    var host = document.getElementById("fbReports");
    host.innerHTML = "";
    (fb.reports.latest || []).forEach(function (report) {
      var problem = PROBLEM_LABELS[report.answers.problem] || report.answers.problem || PROBLEM_LABELS.unspecified;
      var div = document.createElement("div");
      div.className = "report";
      var head = document.createElement("div");
      head.className = "report__head";
      head.textContent = report.createdAt.slice(0, 16).replace("T", " ") + " · " + problem;
      var text = document.createElement("div");
      text.className = "report__text";
      text.textContent = report.comment || "(без текста)";
      div.appendChild(head);
      div.appendChild(text);
      host.appendChild(div);
    });
    if (!(fb.reports.latest || []).length) host.innerHTML = "<div class='empty'>Жалоб за период нет.</div>";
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
    Promise.all([ask("/admin/funnel"), ask("/admin/tutorial-funnel"), ask("/admin/feedback")]).then(function (reports) {
      var report = reports[0];
      document.getElementById("meta").textContent =
        "Когорта: " + report.cohortSize + " регистраций, период " + report.from + " — " + report.to;
      renderRows(report, "rows");
      renderRows(reports[1], "tutorialRows");
      // Обратная связь — часть точки проверки этапа 1.11: метрики и жалобы на одном экране.
      renderFeedback(reports[2]);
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
