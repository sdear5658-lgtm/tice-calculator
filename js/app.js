/**
 * 高校体测成绩一键核算与可视化看板 - 主交互控制器
 */
(function () {
  "use strict";

  var FREE_BATCH_LIMIT = 10;
  var VALID_CODES = ["TIWEI2026", "TICE888", "VIP666"];
  var STORAGE_KEY = "tice_pro_unlocked_v1";

  var Calc = window.FitnessCalculator;
  var STANDARDS = window.FITNESS_STANDARDS;
  var DEMO_TEXT = window.DEMO_BATCH_DATA || "";

  var state = {
    activeTab: "single",
    isUnlocked: readUnlockedFlag(),
    single: {
      gender: "male",
      grade: 1,
      heightCm: 175,
      weightKg: 65,
      vitalCapacity: 4400,
      run50: 7.1,
      sitAndReach: 18.0,
      standingLongJump: 250,
      strength: 15,
      enduranceSec: 220,
      enduranceText: "3'40\""
    },
    singleResult: null,
    batchAllRecords: [],
    batchActiveRecords: [],
    batchErrors: [],
    batchStats: null,
    isFreeTruncated: false,
    pendingActionAfterUnlock: null,
    tableFilter: "all",
    tableSearch: "",
    tableSort: "default",
    chartHitBoxes: {
      donut: null,
      bar: []
    }
  };

  function readUnlockedFlag() {
    try {
      return window.localStorage.getItem(STORAGE_KEY) === "1";
    } catch (e) {
      return false;
    }
  }

  function saveUnlockedFlag() {
    try {
      window.localStorage.setItem(STORAGE_KEY, "1");
    } catch (e) {
      // 忽略受限隐私环境下的存储异常
    }
  }

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str === null || str === undefined ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getGradeClass(gradeLabel) {
    if (gradeLabel === "优秀") return "grade-excellent";
    if (gradeLabel === "良好") return "grade-good";
    if (gradeLabel === "及格") return "grade-pass";
    return "grade-fail";
  }

  function getScoreColor(score) {
    if (score >= 90) return "#10b981";
    if (score >= 80) return "#0ea5e9";
    if (score >= 60) return "#f59e0b";
    return "#f43f5e";
  }

  function getScoreBadgeColors(score) {
    if (score >= 90) return { bg: "#ecfdf5", text: "#059669" };
    if (score >= 80) return { bg: "#eff6ff", text: "#0284c7" };
    if (score >= 60) return { bg: "#fffbeb", text: "#d97706" };
    return { bg: "#fff1f2", text: "#e11d48" };
  }

  var toastTimer = null;
  function showToast(message, isError) {
    var toast = $("toastBanner");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.toggle("is-error", Boolean(isError));
    toast.classList.remove("is-hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toast.classList.add("is-hidden");
    }, 3200);
  }

  function syncExecCommandCopy(text) {
    try {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "0";
      ta.style.left = "0";
      ta.style.width = "2px";
      ta.style.height = "2px";
      ta.style.opacity = "0";
      ta.style.fontSize = "16px";
      document.body.appendChild(ta);

      ta.focus();
      ta.select();
      if (typeof ta.setSelectionRange === "function") {
        ta.setSelectionRange(0, ta.value.length);
      }
      var ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch (err) {
      return false;
    }
  }

  function copyTextToClipboard(text) {
    if (syncExecCommandCopy(text)) {
      return Promise.resolve();
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function" && window.isSecureContext) {
      return new Promise(function (resolve, reject) {
        var settled = false;
        var timer = setTimeout(function () {
          if (!settled) {
            settled = true;
            reject(new Error("clipboard timeout"));
          }
        }, 500);

        navigator.clipboard.writeText(text).then(function () {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve();
          }
        }, function (err) {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(err);
          }
        });
      });
    }
    return Promise.reject(new Error("copy not supported"));
  }

  /* ==================== 1. 顶部授权状态 & Tab 切换 ==================== */
  function updateLicenseUI() {
    var btn = $("licenseBadgeBtn");
    var txt = $("licenseBadgeText");
    if (state.isUnlocked) {
      btn.classList.remove("is-free");
      btn.classList.add("is-unlocked");
      txt.textContent = "全班无限版已解锁 · 支持 CSV 导出";
    } else {
      btn.classList.remove("is-unlocked");
      btn.classList.add("is-free");
      txt.textContent = "免费版（限10人/次）· 点击口令解锁";
    }
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    var isSingle = tabName === "single";

    $("tabBtnSingle").classList.toggle("is-active", isSingle);
    $("tabBtnSingle").setAttribute("aria-selected", String(isSingle));
    $("tabBtnBatch").classList.toggle("is-active", !isSingle);
    $("tabBtnBatch").setAttribute("aria-selected", String(!isSingle));

    $("panelSingle").classList.toggle("is-active", isSingle);
    $("panelBatch").classList.toggle("is-active", !isSingle);

    if (!isSingle && state.batchStats && state.batchActiveRecords.length > 0) {
      window.requestAnimationFrame(function () {
        renderAllCharts();
      });
    }
  }

  /* ==================== 2. 单人快速自测逻辑 ==================== */
  function syncSingleRangesByGender() {
    var isMale = state.single.gender === "male";
    var strengthLabel = $("sStrengthLabel");
    var enduranceLabel = $("sEnduranceLabel");
    var strengthRange = $("sStrengthRange");
    var enduranceRange = $("sEnduranceRange");

    if (isMale) {
      strengthLabel.innerHTML = '引体向上 <span class="weight-pill">10% + 附加</span>';
      enduranceLabel.innerHTML = '1000米跑 <span class="weight-pill">20% + 附加</span>';
      strengthRange.min = "0";
      strengthRange.max = "35";
      enduranceRange.min = "145";
      enduranceRange.max = "390";
    } else {
      strengthLabel.innerHTML = '1分钟仰卧起坐 <span class="weight-pill">10% + 附加</span>';
      enduranceLabel.innerHTML = '800米跑 <span class="weight-pill">20% + 附加</span>';
      strengthRange.min = "10";
      strengthRange.max = "75";
      enduranceRange.min = "140";
      enduranceRange.max = "360";
    }
  }

  function applySinglePreset(level) {
    var gKey = Calc.getGroupKey(state.single.gender, state.single.grade);
    var group = STANDARDS.groups[gKey];
    var bonus = STANDARDS.bonus[gKey];

    function pickLevel(levels, targetScore) {
      for (var i = 0; i < levels.length; i++) {
        if (levels[i][0] === targetScore) return levels[i][1];
      }
      return levels[0][1];
    }

    if (level === "top") {
      state.single.heightCm = state.single.gender === "male" ? 178 : 165;
      state.single.weightKg = state.single.gender === "male" ? 68 : 52;
      state.single.vitalCapacity = group.vitalCapacity.levels[0][1] + 150;
      state.single.run50 = Calc.roundTo(group.run50.levels[0][1] - 0.1, 1);
      state.single.sitAndReach = Calc.roundTo(group.sitAndReach.levels[0][1] + 1.0, 1);
      state.single.standingLongJump = group.standingLongJump.levels[0][1] + 5;
      state.single.strength = bonus.strength.baseValue + 10;
      state.single.enduranceSec = bonus.endurance.baseSeconds - 35;
      if (state.single.gender === "female") {
        state.single.enduranceSec = bonus.endurance.baseSeconds - 50;
      }
    } else if (level === "good") {
      state.single.heightCm = state.single.gender === "male" ? 175 : 163;
      state.single.weightKg = state.single.gender === "male" ? 66 : 51;
      state.single.vitalCapacity = pickLevel(group.vitalCapacity.levels, 85);
      state.single.run50 = pickLevel(group.run50.levels, 85);
      state.single.sitAndReach = pickLevel(group.sitAndReach.levels, 85);
      state.single.standingLongJump = pickLevel(group.standingLongJump.levels, 85);
      state.single.strength = pickLevel(group.strength.levels, 85);
      state.single.enduranceSec = pickLevel(group.endurance.levels, 85);
    } else {
      state.single.heightCm = state.single.gender === "male" ? 173 : 160;
      state.single.weightKg = state.single.gender === "male" ? 68 : 52;
      state.single.vitalCapacity = pickLevel(group.vitalCapacity.levels, 60);
      state.single.run50 = pickLevel(group.run50.levels, 60);
      state.single.sitAndReach = pickLevel(group.sitAndReach.levels, 60);
      state.single.standingLongJump = pickLevel(group.standingLongJump.levels, 60);
      state.single.strength = pickLevel(group.strength.levels, 60);
      state.single.enduranceSec = pickLevel(group.endurance.levels, 60);
    }

    state.single.enduranceText = Calc.formatSecondsToClock(state.single.enduranceSec);
    writeSingleInputsFromState();
    recalculateSingle();
  }

  function writeSingleInputsFromState() {
    $("sHeightInput").value = state.single.heightCm;
    $("sHeightRange").value = state.single.heightCm;
    $("sWeightInput").value = state.single.weightKg;
    $("sWeightRange").value = state.single.weightKg;
    $("sVcInput").value = state.single.vitalCapacity;
    $("sVcRange").value = state.single.vitalCapacity;
    $("sRun50Input").value = state.single.run50;
    $("sRun50Range").value = state.single.run50;
    $("sSitInput").value = state.single.sitAndReach;
    $("sSitRange").value = state.single.sitAndReach;
    $("sJumpInput").value = state.single.standingLongJump;
    $("sJumpRange").value = state.single.standingLongJump;
    $("sStrengthInput").value = state.single.strength;
    $("sStrengthRange").value = state.single.strength;
    $("sEnduranceInput").value = state.single.enduranceText;
    $("sEnduranceRange").value = state.single.enduranceSec;
    $("sEnduranceSecTag").textContent = Math.round(state.single.enduranceSec) + "s";
  }

  function recalculateSingle() {
    try {
      var res = Calc.calculateStudentScore({
        studentId: "自测预览",
        name: "个人体测自测",
        gender: state.single.gender,
        grade: state.single.grade,
        heightCm: state.single.heightCm,
        weightKg: state.single.weightKg,
        vitalCapacity: state.single.vitalCapacity,
        run50: state.single.run50,
        sitAndReach: state.single.sitAndReach,
        standingLongJump: state.single.standingLongJump,
        strength: state.single.strength,
        enduranceSec: state.single.enduranceSec
      });
      state.singleResult = res;
      renderSingleResult(res);
    } catch (err) {
      $("singleOverallGap").textContent = err && err.message ? err.message : "请检查输入数值范围";
    }
  }

  function renderSingleResult(res) {
    var bmiItem = res.items.bmi;
    $("singleBmiPreview").innerHTML =
      "<span>实时 BMI：<strong>" + bmiItem.rawValue.toFixed(1) + "</strong> · " +
      escapeHtml(bmiItem.statusLabel) + "</span>" +
      "<span>单项分 <strong>" + bmiItem.baseScore + "</strong>（权重15%）</span>";

    $("singleGroupBadge").textContent = "适用标准：" + res.groupLabel;
    $("singleTotalScore").textContent = res.totalScore.toFixed(1);
    $("singleStandardScore").textContent = res.standardScore.toFixed(1);
    $("singleBonusScore").textContent = "+" + res.bonusScore;
    $("singleOverallGap").textContent = res.overallGapText;

    var badge = $("singleGradeBadge");
    badge.textContent = res.gradeLabel;
    badge.className = "grade-badge " + getGradeClass(res.gradeLabel);

    var pct = Math.max(0, Math.min(100, (res.totalScore / 120) * 100));
    $("singleScoreBar").style.width = pct.toFixed(1) + "%";

    var html = res.itemList.map(function (item) {
      var colors = getScoreBadgeColors(item.baseScore);
      var barColor = getScoreColor(item.baseScore);
      var bonusBadge = item.bonusScore > 0
        ? '<span class="item-bonus-pill">+' + item.bonusScore + ' 附加</span>'
        : "";
      return (
        '<div class="breakdown-item">' +
          '<div class="breakdown-top">' +
            '<div class="breakdown-name">' +
              '<span>' + escapeHtml(item.name) + '</span>' +
              '<span class="weight-pill">' + Math.round(item.weight * 100) + '%</span>' +
            '</div>' +
            '<div class="breakdown-scores">' +
              '<span class="item-raw-tag">' + escapeHtml(item.displayValue) + '</span>' +
              '<span class="item-score-pill" style="background:' + colors.bg + ';color:' + colors.text + '">' +
                item.baseScore + '分' +
              '</span>' +
              bonusBadge +
            '</div>' +
          '</div>' +
          '<div class="item-bar-track">' +
            '<div class="item-bar-fill" style="width:' + Math.min(100, item.baseScore) + '%;background:' + barColor + '"></div>' +
          '</div>' +
          '<div class="breakdown-bottom">' +
            '<span class="breakdown-gap">' + escapeHtml(item.gapText) + '</span>' +
            '<span>折算：<strong>' + item.weightedScore + '</strong> 分</span>' +
          '</div>' +
        '</div>'
      );
    }).join("");

    $("singleBreakdownList").innerHTML = html;
  }

  function bindSingleControls() {
    $("singleGenderGroup").addEventListener("click", function (e) {
      var btn = e.target.closest(".seg-btn");
      if (!btn) return;
      var newGender = btn.getAttribute("data-gender");
      if (newGender === state.single.gender) return;

      state.single.gender = newGender;
      Array.prototype.forEach.call($("singleGenderGroup").querySelectorAll(".seg-btn"), function (el) {
        el.classList.toggle("is-active", el === btn);
      });
      syncSingleRangesByGender();
      applySinglePreset("good");
    });

    $("singleGradeGroup").addEventListener("click", function (e) {
      var btn = e.target.closest(".seg-btn");
      if (!btn) return;
      state.single.grade = parseInt(btn.getAttribute("data-grade"), 10);
      Array.prototype.forEach.call($("singleGradeGroup").querySelectorAll(".seg-btn"), function (el) {
        el.classList.toggle("is-active", el === btn);
      });
      recalculateSingle();
    });

    function linkNumericPair(inputId, rangeId, propKey) {
      var inputEl = $(inputId);
      var rangeEl = $(rangeId);

      rangeEl.addEventListener("input", function () {
        var v = parseFloat(rangeEl.value);
        state.single[propKey] = v;
        inputEl.value = v;
        recalculateSingle();
      });

      inputEl.addEventListener("input", function () {
        var v = parseFloat(inputEl.value);
        if (!isFinite(v)) return;
        state.single[propKey] = v;
        var minR = parseFloat(rangeEl.min);
        var maxR = parseFloat(rangeEl.max);
        rangeEl.value = Math.max(minR, Math.min(maxR, v));
        recalculateSingle();
      });
    }

    linkNumericPair("sHeightInput", "sHeightRange", "heightCm");
    linkNumericPair("sWeightInput", "sWeightRange", "weightKg");
    linkNumericPair("sVcInput", "sVcRange", "vitalCapacity");
    linkNumericPair("sRun50Input", "sRun50Range", "run50");
    linkNumericPair("sSitInput", "sSitRange", "sitAndReach");
    linkNumericPair("sJumpInput", "sJumpRange", "standingLongJump");
    linkNumericPair("sStrengthInput", "sStrengthRange", "strength");

    // 耐力长跑双绑（文本多格式解析 <-> 滑块秒数）
    $("sEnduranceRange").addEventListener("input", function () {
      var sec = parseInt($("sEnduranceRange").value, 10);
      state.single.enduranceSec = sec;
      state.single.enduranceText = Calc.formatSecondsToClock(sec);
      $("sEnduranceInput").value = state.single.enduranceText;
      $("sEnduranceSecTag").textContent = sec + "s";
      recalculateSingle();
    });

    $("sEnduranceInput").addEventListener("input", function () {
      var raw = $("sEnduranceInput").value;
      state.single.enduranceText = raw;
      var parsed = Calc.parseTimeToSeconds(raw);
      if (isFinite(parsed) && parsed >= 60 && parsed <= 900) {
        state.single.enduranceSec = parsed;
        var minR = parseInt($("sEnduranceRange").min, 10);
        var maxR = parseInt($("sEnduranceRange").max, 10);
        $("sEnduranceRange").value = Math.max(minR, Math.min(maxR, Math.round(parsed)));
        $("sEnduranceSecTag").textContent = parsed + "s";
        recalculateSingle();
      } else {
        $("sEnduranceSecTag").textContent = "--";
      }
    });

    $("btnSinglePresetPass").addEventListener("click", function () { applySinglePreset("pass"); });
    $("btnSinglePresetGood").addEventListener("click", function () { applySinglePreset("good"); });
    $("btnSinglePresetTop").addEventListener("click", function () { applySinglePreset("top"); });
    $("btnSingleOpenDetail").addEventListener("click", function () {
      if (state.singleResult) {
        openDetailModal(state.singleResult);
      }
    });
  }

  /* ==================== 3. 班级批量解析与看板逻辑 ==================== */
  function updateBatchLineCounter() {
    var lines = ($("batchTextarea").value || "")
      .split(/\r?\n/)
      .map(function (l) { return l.trim(); })
      .filter(function (l) { return l.length > 0 && !/学号|姓名|肺活量/.test(l); });
    $("batchLineCounter").textContent = "当前识别约 " + lines.length + " 名学生行";
  }

  function runBatchCalculation(triggeredByDemo) {
    var rawText = $("batchTextarea").value || "";
    var parsed = Calc.parseBatchText(rawText);
    state.batchAllRecords = parsed.records;
    state.batchErrors = parsed.errors;

    renderBatchErrors(parsed.errors);

    if (parsed.records.length === 0) {
      state.batchActiveRecords = [];
      state.batchStats = null;
      state.isFreeTruncated = false;
      $("freeLimitBanner").classList.add("is-hidden");
      $("batchDashboardSection").classList.add("is-hidden");
      $("batchEmptyState").classList.remove("is-hidden");
      return;
    }

    var totalCount = parsed.records.length;
    if (!state.isUnlocked && totalCount > FREE_BATCH_LIMIT) {
      state.isFreeTruncated = true;
      state.batchActiveRecords = parsed.records.slice(0, FREE_BATCH_LIMIT);
      $("freeLimitBanner").classList.remove("is-hidden");
      $("freeLimitBannerText").textContent =
        "本次共识别 " + totalCount + " 名学生，免费体验版仅展示前 " + FREE_BATCH_LIMIT + " 人核算结果；解锁后立即查看全班 " + totalCount + " 人！";

      var reasonMsg = triggeredByDemo
        ? "已填入 25 人演示数据并先行展示前 10 人体验看板。输入兑换口令，即可立即解锁全部 25 人完整核算与 CSV 导出！"
        : "检测到本次粘贴了 " + totalCount + " 名学生，免费版单次最多支持 10 人核算。输入兑换口令，即可立即解锁全班无限人数核算！";
      state.pendingActionAfterUnlock = "rerunBatch";
      openUnlockModal(reasonMsg);
    } else {
      state.isFreeTruncated = false;
      state.batchActiveRecords = parsed.records.slice();
      $("freeLimitBanner").classList.add("is-hidden");
    }

    state.batchStats = Calc.computeClassStats(state.batchActiveRecords);
    $("batchEmptyState").classList.add("is-hidden");
    $("batchDashboardSection").classList.remove("is-hidden");

    renderDashboard();
    renderResultsTable();
    window.requestAnimationFrame(function () {
      renderAllCharts();
    });
  }

  function renderBatchErrors(errors) {
    var box = $("batchErrorBox");
    if (!errors || errors.length === 0) {
      box.classList.add("is-hidden");
      box.innerHTML = "";
      return;
    }
    var listHtml = errors.slice(0, 6).map(function (err) {
      return "<li>第 " + err.lineNumber + " 行：<strong>" + escapeHtml(err.reason) + "</strong>（" + escapeHtml(err.rawLine) + "）</li>";
    }).join("");
    var moreTip = errors.length > 6 ? "<p style='margin:6px 0 0'>另有 " + (errors.length - 6) + " 行格式异常已略过。</p>" : "";
    box.innerHTML = "<strong>以下数据行未能解析（已跳过）：</strong><ul>" + listHtml + "</ul>" + moreTip;
    box.classList.remove("is-hidden");
  }

  function renderDashboard() {
    var stats = state.batchStats;
    var records = state.batchActiveRecords;
    if (!stats) return;

    var maleCount = 0;
    var femaleCount = 0;
    for (var i = 0; i < records.length; i++) {
      if (records[i].gender === "male") maleCount++;
      else femaleCount++;
    }

    $("dashboardScopeBadge").textContent = state.isFreeTruncated
      ? "当前展示前 " + records.length + " 人（共 " + state.batchAllRecords.length + " 人）"
      : "已核算 " + records.length + " 人";

    $("kpiTotalCount").textContent = stats.count;
    $("kpiGenderSub").textContent = "男生 " + maleCount + " 人 · 女生 " + femaleCount + " 人";
    $("kpiAvgScore").textContent = stats.avgTotalScore.toFixed(1);
    $("kpiMinMaxSub").textContent = "最高 " + stats.maxTotalScore.toFixed(1) + " · 最低 " + stats.minTotalScore.toFixed(1);
    $("kpiExcellentRate").textContent = stats.excellentRate.toFixed(1) + "%";
    $("kpiExcellentSub").textContent = "优秀 " + stats.gradeCounts["优秀"] + " 人 · 良好 " + stats.gradeCounts["良好"] + " 人";
    $("kpiPassRate").textContent = stats.passRate.toFixed(1) + "%";
    $("kpiFailSub").textContent = "及格以上 " + stats.passCount + " 人 · 不及格 " + stats.failCount + " 人";

    if (stats.strongestItem && stats.weakestItem) {
      $("barChartInsight").textContent =
        "优势项：" + stats.strongestItem.name + "（均分 " + stats.strongestItem.avgBaseScore + "） · 最需加强：" +
        stats.weakestItem.name + "（均分 " + stats.weakestItem.avgBaseScore + "）";
    }
  }

  /* ==================== 4. 原生 Canvas 高清图表渲染 ==================== */
  function setupHiDpiCanvas(canvas) {
    var parent = canvas.parentElement;
    var width = Math.max(260, parent.clientWidth);
    var height = Math.max(220, parent.clientHeight);
    var dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    var ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, width: width, height: height };
  }

  function renderAllCharts() {
    if (!state.batchStats || state.batchActiveRecords.length === 0) return;
    drawDonutChart(state.batchStats);
    drawItemBarChart(state.batchStats);
  }

  function drawDonutChart(stats) {
    var canvas = $("gradeDonutCanvas");
    var setup = setupHiDpiCanvas(canvas);
    var ctx = setup.ctx;
    var width = setup.width;
    var height = setup.height;

    ctx.clearRect(0, 0, width, height);

    var segmentsDef = [
      { label: "优秀", count: stats.gradeCounts["优秀"], color: "#10b981" },
      { label: "良好", count: stats.gradeCounts["良好"], color: "#0ea5e9" },
      { label: "及格", count: stats.gradeCounts["及格"], color: "#f59e0b" },
      { label: "不及格", count: stats.gradeCounts["不及格"], color: "#f43f5e" }
    ];

    var cx = width / 2;
    var cy = height / 2;
    var outerR = Math.min(width, height) * 0.41;
    var innerR = outerR * 0.62;
    var total = stats.count;

    if (total === 0) return;

    var startAngle = -Math.PI / 2;
    var arcs = [];
    var nonZeroCount = segmentsDef.filter(function (s) { return s.count > 0; }).length;
    var gapAngle = nonZeroCount > 1 ? 0.03 : 0;

    for (var i = 0; i < segmentsDef.length; i++) {
      var seg = segmentsDef[i];
      if (seg.count <= 0) continue;
      var sweep = (seg.count / total) * Math.PI * 2;
      var drawStart = startAngle + gapAngle / 2;
      var drawEnd = startAngle + sweep - gapAngle / 2;
      if (drawEnd <= drawStart) {
        drawStart = startAngle;
        drawEnd = startAngle + sweep;
      }

      ctx.beginPath();
      ctx.arc(cx, cy, outerR, drawStart, drawEnd);
      ctx.arc(cx, cy, innerR, drawEnd, drawStart, true);
      ctx.closePath();
      ctx.fillStyle = seg.color;
      ctx.fill();

      arcs.push({
        label: seg.label,
        count: seg.count,
        pct: ((seg.count / total) * 100).toFixed(1),
        color: seg.color,
        start: startAngle,
        end: startAngle + sweep
      });
      startAngle += sweep;
    }

    state.chartHitBoxes.donut = {
      cx: cx,
      cy: cy,
      innerR: innerR,
      outerR: outerR,
      arcs: arcs
    };

    // 中心文字
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#64748b";
    ctx.font = "600 12px PingFang SC, Microsoft YaHei, sans-serif";
    ctx.fillText("综合及格率", cx, cy - 16);

    ctx.fillStyle = "#0f172a";
    ctx.font = "900 26px PingFang SC, Microsoft YaHei, sans-serif";
    ctx.fillText(stats.passRate.toFixed(1) + "%", cx, cy + 10);

    ctx.fillStyle = "#0284c7";
    ctx.font = "700 11px PingFang SC, Microsoft YaHei, sans-serif";
    ctx.fillText("共 " + total + " 人", cx, cy + 32);

    // 渲染图例
    $("donutLegend").innerHTML = segmentsDef.map(function (seg) {
      var pct = total > 0 ? ((seg.count / total) * 100).toFixed(1) : "0.0";
      return (
        '<div class="legend-item">' +
          '<span class="legend-left"><span class="legend-dot" style="background:' + seg.color + '"></span>' + seg.label + '</span>' +
          '<span><strong>' + seg.count + '</strong> 人 (' + pct + '%)</span>' +
        '</div>'
      );
    }).join("");
  }

  function drawRoundedTopRect(ctx, x, y, w, h, r) {
    var radius = Math.min(r, w / 2, h);
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
  }

  function drawItemBarChart(stats) {
    var canvas = $("itemBarCanvas");
    var setup = setupHiDpiCanvas(canvas);
    var ctx = setup.ctx;
    var width = setup.width;
    var height = setup.height;

    ctx.clearRect(0, 0, width, height);

    var padLeft = 38;
    var padRight = 16;
    var padTop = 26;
    var padBottom = 42;
    var plotW = width - padLeft - padRight;
    var plotH = height - padTop - padBottom;

    // 网格线与 Y 轴刻度
    var ticks = [0, 20, 40, 60, 80, 100];
    ctx.font = "600 11px PingFang SC, Microsoft YaHei, sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";

    for (var t = 0; t < ticks.length; t++) {
      var val = ticks[t];
      var y = padTop + plotH - (val / 100) * plotH;

      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      if (val === 60) {
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = "rgba(245, 158, 11, 0.75)";
        ctx.lineWidth = 1.4;
      } else {
        ctx.setLineDash([]);
        ctx.strokeStyle = "#e2e8f0";
        ctx.lineWidth = 1;
      }
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = val === 60 ? "#d97706" : "#94a3b8";
      ctx.fillText(String(val), padLeft - 8, y);
    }

    var shortNames = {
      bmi: "BMI",
      vitalCapacity: "肺活量",
      run50: "50米",
      sitAndReach: "体前屈",
      standingLongJump: "立定跳远",
      strength: "引体/仰卧",
      endurance: "长跑"
    };

    var items = stats.itemAvgScores;
    var count = items.length;
    var slotW = plotW / count;
    var barW = Math.min(38, Math.max(18, slotW * 0.54));

    state.chartHitBoxes.bar = [];

    for (var i = 0; i < count; i++) {
      var item = items[i];
      var barH = Math.max(2, (item.avgBaseScore / 100) * plotH);
      var x = padLeft + i * slotW + (slotW - barW) / 2;
      var yBar = padTop + plotH - barH;

      var grad = ctx.createLinearGradient(x, yBar, x, padTop + plotH);
      if (item.avgBaseScore >= 85) {
        grad.addColorStop(0, "#10b981");
        grad.addColorStop(1, "#34d399");
      } else if (item.avgBaseScore >= 70) {
        grad.addColorStop(0, "#0284c7");
        grad.addColorStop(1, "#38bdf8");
      } else if (item.avgBaseScore >= 60) {
        grad.addColorStop(0, "#f59e0b");
        grad.addColorStop(1, "#fbbf24");
      } else {
        grad.addColorStop(0, "#e11d48");
        grad.addColorStop(1, "#fb7185");
      }

      drawRoundedTopRect(ctx, x, yBar, barW, barH, 7);
      ctx.fillStyle = grad;
      ctx.fill();

      // 柱顶分值
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillStyle = "#0f172a";
      ctx.font = "800 11px PingFang SC, Microsoft YaHei, sans-serif";
      ctx.fillText(item.avgBaseScore.toFixed(1), x + barW / 2, yBar - 4);

      // X 轴标签
      ctx.textBaseline = "top";
      ctx.fillStyle = "#475569";
      ctx.font = "700 11px PingFang SC, Microsoft YaHei, sans-serif";
      ctx.fillText(shortNames[item.key] || item.name, x + barW / 2, padTop + plotH + 10);

      state.chartHitBoxes.bar.push({
        x: x - 4,
        y: padTop,
        w: barW + 8,
        h: plotH,
        item: item
      });
    }
  }

  function bindChartHoverTooltips() {
    var donutCanvas = $("gradeDonutCanvas");
    var donutTip = $("chartTooltipDonut");

    donutCanvas.addEventListener("mousemove", function (e) {
      var box = state.chartHitBoxes.donut;
      if (!box) return;
      var rect = donutCanvas.getBoundingClientRect();
      var mx = e.clientX - rect.left;
      var my = e.clientY - rect.top;
      var dx = mx - box.cx;
      var dy = my - box.cy;
      var dist = Math.sqrt(dx * dx + dy * dy);

      if (dist < box.innerR || dist > box.outerR) {
        donutTip.classList.add("is-hidden");
        return;
      }

      var angle = Math.atan2(dy, dx);
      if (angle < -Math.PI / 2) angle += Math.PI * 2;

      var hit = null;
      for (var i = 0; i < box.arcs.length; i++) {
        if (angle >= box.arcs[i].start && angle <= box.arcs[i].end) {
          hit = box.arcs[i];
          break;
        }
      }
      if (!hit) {
        donutTip.classList.add("is-hidden");
        return;
      }

      donutTip.innerHTML = "<strong>" + hit.label + "</strong>：" + hit.count + " 人（占比 " + hit.pct + "%）";
      donutTip.style.left = Math.min(rect.width - 140, Math.max(8, mx + 12)) + "px";
      donutTip.style.top = Math.max(8, my - 36) + "px";
      donutTip.classList.remove("is-hidden");
    });

    donutCanvas.addEventListener("mouseleave", function () {
      donutTip.classList.add("is-hidden");
    });

    var barCanvas = $("itemBarCanvas");
    var barTip = $("chartTooltipBar");

    barCanvas.addEventListener("mousemove", function (e) {
      var boxes = state.chartHitBoxes.bar;
      if (!boxes || boxes.length === 0) return;
      var rect = barCanvas.getBoundingClientRect();
      var mx = e.clientX - rect.left;
      var my = e.clientY - rect.top;

      var hit = null;
      for (var i = 0; i < boxes.length; i++) {
        var b = boxes[i];
        if (mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h) {
          hit = b.item;
          break;
        }
      }

      if (!hit) {
        barTip.classList.add("is-hidden");
        return;
      }

      barTip.innerHTML =
        "<strong>" + escapeHtml(hit.name) + "</strong><br/>" +
        "平均得分率：" + hit.avgBaseScore.toFixed(1) + " / 100<br/>" +
        "单项及格率：" + hit.passRate.toFixed(1) + "% · 均贡献 " + hit.avgWeightedScore + " 分";
      barTip.style.left = Math.min(rect.width - 170, Math.max(8, mx + 12)) + "px";
      barTip.style.top = Math.max(8, my - 56) + "px";
      barTip.classList.remove("is-hidden");
    });

    barCanvas.addEventListener("mouseleave", function () {
      barTip.classList.add("is-hidden");
    });
  }

  /* ==================== 5. 成绩明细表（排序、筛选、搜索） ==================== */
  function getFilteredSortedRecords() {
    var list = state.batchActiveRecords.slice();
    var kw = state.tableSearch.trim().toLowerCase();

    if (kw) {
      list = list.filter(function (st) {
        return st.name.toLowerCase().indexOf(kw) !== -1 ||
          st.studentId.toLowerCase().indexOf(kw) !== -1;
      });
    }

    if (state.tableFilter === "优秀") {
      list = list.filter(function (st) { return st.gradeLabel === "优秀"; });
    } else if (state.tableFilter === "及格以上") {
      list = list.filter(function (st) { return st.totalScore >= 60; });
    } else if (state.tableFilter === "不及格") {
      list = list.filter(function (st) { return st.totalScore < 60; });
    }

    if (state.tableSort === "desc") {
      list.sort(function (a, b) { return b.totalScore - a.totalScore; });
    } else if (state.tableSort === "asc") {
      list.sort(function (a, b) { return a.totalScore - b.totalScore; });
    }

    return list;
  }

  function renderResultsTable() {
    var list = getFilteredSortedRecords();
    var tbody = $("resultsTableBody");
    var emptyTip = $("tableEmptyFilter");

    if (list.length === 0) {
      tbody.innerHTML = "";
      emptyTip.classList.remove("is-hidden");
      return;
    }

    emptyTip.classList.add("is-hidden");
    tbody.innerHTML = list.map(function (st, idx) {
      var isFail = st.totalScore < 60;
      var gradeCls = getGradeClass(st.gradeLabel);
      var it = st.items;
      return (
        '<tr class="' + (isFail ? "is-fail-row" : "") + '" data-row-index="' + st.rowIndex + '">' +
          "<td>" + (idx + 1) + "</td>" +
          "<td>" + escapeHtml(st.studentId) + "</td>" +
          "<td><strong>" + escapeHtml(st.name) + "</strong></td>" +
          "<td>" + escapeHtml(st.groupLabel) + "</td>" +
          "<td>" + it.bmi.rawValue.toFixed(1) + '<span class="sub-mini-score">' + it.bmi.statusLabel + " " + it.bmi.baseScore + "分</span></td>" +
          "<td>" + st.raw.vitalCapacity + '<span class="sub-mini-score">' + it.vitalCapacity.baseScore + "分</span></td>" +
          "<td>" + st.raw.run50 + 's<span class="sub-mini-score">' + it.run50.baseScore + "分</span></td>" +
          "<td>" + st.raw.sitAndReach + 'cm<span class="sub-mini-score">' + it.sitAndReach.baseScore + "分</span></td>" +
          "<td>" + st.raw.standingLongJump + 'cm<span class="sub-mini-score">' + it.standingLongJump.baseScore + "分</span></td>" +
          "<td>" + st.raw.strength + '次<span class="sub-mini-score">' + it.strength.baseScore + (it.strength.bonusScore > 0 ? " +" + it.strength.bonusScore : "") + "分</span></td>" +
          "<td>" + escapeHtml(st.raw.enduranceDisplay) + '<span class="sub-mini-score">' + it.endurance.baseScore + (it.endurance.bonusScore > 0 ? " +" + it.endurance.bonusScore : "") + "分</span></td>" +
          "<td>" + st.standardScore.toFixed(1) + "</td>" +
          "<td>" + (st.bonusScore > 0 ? '<strong class="text-emerald">+' + st.bonusScore + "</strong>" : "0") + "</td>" +
          '<td class="total-score-cell">' + st.totalScore.toFixed(1) + "</td>" +
          '<td><span class="grade-badge ' + gradeCls + '">' + st.gradeLabel + "</span></td>" +
          '<td><button type="button" class="link-btn">明细</button></td>' +
        "</tr>"
      );
    }).join("");
  }

  /* ==================== 6. 防纠纷个人得分明细抽屉 ==================== */
  function openDetailModal(student) {
    $("detailGroupChip").textContent = "适用标准：" + student.groupLabel;
    $("detailModalTitle").textContent = student.name + " · 个人体测得分明细单";
    $("detailStudentMeta").textContent =
      "学号 " + student.studentId + " · " + student.genderText + " · " + student.gradeText +
      " · 身高 " + student.heightCm + "cm · 体重 " + student.weightKg + "kg";

    $("detailStdScore").textContent = student.standardScore.toFixed(2).replace(/\.00$/, ".0");
    $("detailBonusScore").textContent = "+" + student.bonusScore;
    $("detailTotalScore").textContent = student.totalScore.toFixed(1);

    var gradeBadge = $("detailGradeBadge");
    gradeBadge.textContent = student.gradeLabel;
    gradeBadge.className = "grade-badge " + getGradeClass(student.gradeLabel);

    $("detailOverallGap").textContent = "综合评定提示：" + student.overallGapText;

    $("detailItemsContainer").innerHTML = student.itemList.map(function (item) {
      var badgeColors = getScoreBadgeColors(item.baseScore);
      var bonusTxt = item.bonusScore > 0 ? "（含附加分 +" + item.bonusScore + "）" : "";
      return (
        '<div class="detail-item-card">' +
          '<div class="detail-item-head">' +
            '<span class="detail-item-title">' + escapeHtml(item.name) + ' <span class="weight-pill">权重 ' + Math.round(item.weight * 100) + '%</span></span>' +
            '<span class="item-score-pill" style="background:' + badgeColors.bg + ';color:' + badgeColors.text + '">' +
              item.baseScore + ' 分' + escapeHtml(bonusTxt) +
            '</span>' +
          '</div>' +
          '<div class="detail-item-meta">' +
            '<div><span>实测原始成绩</span><strong>' + escapeHtml(item.displayValue) + '</strong></div>' +
            '<div><span>国标单项分</span><strong>' + item.baseScore + ' 分' + (item.bonusScore > 0 ? " (+" + item.bonusScore + ")" : "") + '</strong></div>' +
            '<div><span>权重折算得分</span><strong>' + item.weightedScore + ' 分</strong></div>' +
          '</div>' +
          '<div class="detail-gap-line">差距诊断：' + escapeHtml(item.gapText) + '</div>' +
        '</div>'
      );
    }).join("");

    $("detailModal").classList.remove("is-hidden");
  }

  function closeDetailModal() {
    $("detailModal").classList.add("is-hidden");
  }

  /* ==================== 7. 商业化口令解锁与 CSV 导出 ==================== */
  function openUnlockModal(reasonText) {
    if (reasonText) {
      $("unlockReasonText").textContent = reasonText;
    } else {
      $("unlockReasonText").textContent =
        "免费版支持单人无限自测与最多 10 人班级批量体验。输入兑换口令，立即解锁全班无限人数核算与标准 Excel/CSV 导出！";
    }
    $("unlockFeedback").textContent = "";
    $("unlockFeedback").className = "unlock-feedback";
    $("unlockCodeInput").value = "";
    $("unlockModal").classList.remove("is-hidden");
    setTimeout(function () {
      $("unlockCodeInput").focus();
    }, 60);
  }

  function closeUnlockModal() {
    $("unlockModal").classList.add("is-hidden");
  }

  function handleUnlockSubmit(e) {
    e.preventDefault();
    var rawCode = ($("unlockCodeInput").value || "").trim().toUpperCase();
    var feedback = $("unlockFeedback");

    if (!rawCode) {
      feedback.textContent = "请输入兑换口令后再验证。";
      feedback.className = "unlock-feedback is-error";
      return;
    }

    if (VALID_CODES.indexOf(rawCode) === -1) {
      feedback.textContent = "口令无效或已过期，请核对后重试（如 TIWEI2026 等官方发放口令）。";
      feedback.className = "unlock-feedback is-error";
      return;
    }

    state.isUnlocked = true;
    saveUnlockedFlag();
    updateLicenseUI();

    feedback.textContent = "兑换成功！已永久解锁全班无限人数核算与 CSV 成绩单导出。";
    feedback.className = "unlock-feedback is-success";

    var nextAction = state.pendingActionAfterUnlock;
    state.pendingActionAfterUnlock = null;

    setTimeout(function () {
      closeUnlockModal();
      if (nextAction === "rerunBatch") {
        runBatchCalculation(false);
      } else if (nextAction === "exportCsv") {
        if (state.batchAllRecords.length > state.batchActiveRecords.length) {
          runBatchCalculation(false);
        }
        downloadBatchCsv();
      } else if (state.batchAllRecords.length > state.batchActiveRecords.length) {
        runBatchCalculation(false);
      }
    }, 520);
  }

  function downloadBatchCsv() {
    if (!state.batchActiveRecords || state.batchActiveRecords.length === 0) return;
    var csvText = Calc.buildCsvContent(state.batchActiveRecords);
    var blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
    var url = URL.createObjectURL(blob);
    var dateStr = new Date().toISOString().slice(0, 10);

    var a = document.createElement("a");
    a.href = url;
    a.download = "高校体测成绩核算单_" + dateStr + ".csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  /* ==================== 8. 原生 Canvas 社交分享战报长图生成 ==================== */
  function drawPosterRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function renderClassPoster() {
    var stats = state.batchStats;
    var records = state.batchActiveRecords;
    if (!stats || records.length === 0) return "";

    var canvas = $("posterCanvas");
    var W = 1080;
    var H = 1560;
    canvas.width = W;
    canvas.height = H;
    var ctx = canvas.getContext("2d");

    // 整体浅色底板
    ctx.fillStyle = "#f1f6fb";
    ctx.fillRect(0, 0, W, H);

    // 顶部运动科技深蓝绿渐变头图
    var headGrad = ctx.createLinearGradient(0, 0, W, 330);
    headGrad.addColorStop(0, "#0b2545");
    headGrad.addColorStop(0.55, "#0369a1");
    headGrad.addColorStop(1, "#059669");
    ctx.fillStyle = headGrad;
    ctx.fillRect(0, 0, W, 330);

    // 装饰几何圆环
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(930, 80, 170, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(930, 80, 110, 0, Math.PI * 2);
    ctx.stroke();

    // 标签
    drawPosterRoundRect(ctx, 64, 54, 296, 40, 20);
    ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
    ctx.fill();
    ctx.fillStyle = "#e0f2fe";
    ctx.font = "700 20px PingFang SC, Microsoft YaHei, sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("国标 2014 修订版 · 大学组", 84, 74);

    // 战报标题
    var titleText = ($("posterClassTitleInput").value || "高校班级体测大数据战报").trim();
    ctx.fillStyle = "#ffffff";
    ctx.font = "900 46px PingFang SC, Microsoft YaHei, sans-serif";
    ctx.fillText(titleText, 64, 152);

    var dateStr = new Date().toLocaleDateString("zh-CN");
    ctx.fillStyle = "rgba(224, 242, 254, 0.9)";
    ctx.font = "600 23px PingFang SC, Microsoft YaHei, sans-serif";
    ctx.fillText("核算日期：" + dateStr + "  |  实测人数：" + stats.count + " 人  |  均分 " + stats.avgTotalScore.toFixed(1) + " 分", 64, 212);

    // 4 个核心指标浮动卡片
    var kpis = [
      { label: "参考人数", value: stats.count + " 人", sub: "实测有效", color: "#0f172a" },
      { label: "班级均分", value: stats.avgTotalScore.toFixed(1), sub: "最高 " + stats.maxTotalScore.toFixed(1), color: "#0284c7" },
      { label: "优秀率", value: stats.excellentRate.toFixed(1) + "%", sub: "优秀 " + stats.gradeCounts["优秀"] + " 人", color: "#059669" },
      { label: "及格率", value: stats.passRate.toFixed(1) + "%", sub: "不及格 " + stats.failCount + " 人", color: stats.failCount > 0 ? "#d97706" : "#059669" }
    ];

    var cardW = 224;
    var cardGap = 18;
    var startX = 64;
    for (var k = 0; k < kpis.length; k++) {
      var kx = startX + k * (cardW + cardGap);
      drawPosterRoundRect(ctx, kx, 266, cardW, 146, 20);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.strokeStyle = "#dbe7f3";
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = "#64748b";
      ctx.font = "700 20px PingFang SC, Microsoft YaHei, sans-serif";
      ctx.fillText(kpis[k].label, kx + 22, 304);

      ctx.fillStyle = kpis[k].color;
      ctx.font = "900 40px PingFang SC, Microsoft YaHei, sans-serif";
      ctx.fillText(kpis[k].value, kx + 22, 352);

      ctx.fillStyle = "#94a3b8";
      ctx.font = "600 18px PingFang SC, Microsoft YaHei, sans-serif";
      ctx.fillText(kpis[k].sub, kx + 22, 392);
    }

    // 模块一：等级分布占比条
    drawPosterRoundRect(ctx, 64, 444, 952, 206, 22);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.fillStyle = "#0f172a";
    ctx.font = "800 28px PingFang SC, Microsoft YaHei, sans-serif";
    ctx.fillText("班级体测等级分布", 96, 490);

    var gradeSegs = [
      { label: "优秀 (≥90)", count: stats.gradeCounts["优秀"], color: "#10b981" },
      { label: "良好 (80-89.9)", count: stats.gradeCounts["良好"], color: "#0ea5e9" },
      { label: "及格 (60-79.9)", count: stats.gradeCounts["及格"], color: "#f59e0b" },
      { label: "不及格 (<60)", count: stats.gradeCounts["不及格"], color: "#f43f5e" }
    ];

    var barX = 96;
    var barY = 528;
    var barTotalW = 888;
    var barH = 34;

    drawPosterRoundRect(ctx, barX, barY, barTotalW, barH, 17);
    ctx.save();
    ctx.clip();
    var curX = barX;
    for (var g = 0; g < gradeSegs.length; g++) {
      var segW = (gradeSegs[g].count / stats.count) * barTotalW;
      if (segW > 0) {
        ctx.fillStyle = gradeSegs[g].color;
        ctx.fillRect(curX, barY, segW + 1, barH);
        curX += segW;
      }
    }
    ctx.restore();

    for (var l = 0; l < gradeSegs.length; l++) {
      var lx = 96 + l * 224;
      ctx.fillStyle = gradeSegs[l].color;
      drawPosterRoundRect(ctx, lx, 588, 16, 16, 4);
      ctx.fill();
      ctx.fillStyle = "#334155";
      ctx.font = "700 20px PingFang SC, Microsoft YaHei, sans-serif";
      var gPct = ((gradeSegs[l].count / stats.count) * 100).toFixed(0);
      ctx.fillText(gradeSegs[l].label.split(" ")[0] + " " + gradeSegs[l].count + "人 (" + gPct + "%)", lx + 24, 597);
    }

    // 模块二：7 大单项平均得分率横向对比
    drawPosterRoundRect(ctx, 64, 678, 952, 434, 22);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.fillStyle = "#0f172a";
    ctx.font = "800 28px PingFang SC, Microsoft YaHei, sans-serif";
    ctx.fillText("各单项平均得分表现（满分100）", 96, 724);

    if (stats.weakestItem && stats.strongestItem) {
      ctx.fillStyle = "#0369a1";
      ctx.font = "700 20px PingFang SC, Microsoft YaHei, sans-serif";
      ctx.textAlign = "right";
      ctx.fillText("最强：" + stats.strongestItem.name + "  |  最弱：" + stats.weakestItem.name, 984, 724);
      ctx.textAlign = "left";
    }

    var itemNamesMap = {
      bmi: "BMI 指数",
      vitalCapacity: "肺活量",
      run50: "50米跑",
      sitAndReach: "坐位体前屈",
      standingLongJump: "立定跳远",
      strength: "引体 / 仰卧",
      endurance: "1000m / 800m"
    };

    for (var m = 0; m < stats.itemAvgScores.length; m++) {
      var it = stats.itemAvgScores[m];
      var rowY = 776 + m * 46;
      ctx.fillStyle = "#334155";
      ctx.font = "700 21px PingFang SC, Microsoft YaHei, sans-serif";
      ctx.fillText(itemNamesMap[it.key] || it.name, 96, rowY);

      var trackX = 278;
      var trackW = 580;
      drawPosterRoundRect(ctx, trackX, rowY - 11, trackW, 22, 11);
      ctx.fillStyle = "#e8eff7";
      ctx.fill();

      var fillW = Math.max(12, (it.avgBaseScore / 100) * trackW);
      drawPosterRoundRect(ctx, trackX, rowY - 11, fillW, 22, 11);
      ctx.fillStyle = getScoreColor(it.avgBaseScore);
      ctx.fill();

      ctx.fillStyle = "#0f172a";
      ctx.font = "800 21px PingFang SC, Microsoft YaHei, sans-serif";
      ctx.textAlign = "right";
      ctx.fillText(it.avgBaseScore.toFixed(1) + " 分", 984, rowY);
      ctx.textAlign = "left";
    }

    // 模块三：体测红榜 Top 3 & 补测预警
    var sortedTop = records.slice().sort(function (a, b) { return b.totalScore - a.totalScore; }).slice(0, 3);
    drawPosterRoundRect(ctx, 64, 1140, 464, 248, 22);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.fillStyle = "#059669";
    ctx.font = "800 26px PingFang SC, Microsoft YaHei, sans-serif";
    ctx.fillText("班级体测红榜 TOP 3", 94, 1184);

    for (var rIdx = 0; rIdx < sortedTop.length; rIdx++) {
      var st = sortedTop[rIdx];
      var ry = 1234 + rIdx * 48;
      ctx.fillStyle = rIdx === 0 ? "#f59e0b" : "#0284c7";
      ctx.font = "900 22px PingFang SC, Microsoft YaHei, sans-serif";
      ctx.fillText("No." + (rIdx + 1), 94, ry);

      ctx.fillStyle = "#0f172a";
      ctx.font = "700 22px PingFang SC, Microsoft YaHei, sans-serif";
      ctx.fillText(st.name + " (" + st.genderText + ")", 164, ry);

      ctx.textAlign = "right";
      ctx.fillStyle = "#059669";
      ctx.font = "900 24px PingFang SC, Microsoft YaHei, sans-serif";
      ctx.fillText(st.totalScore.toFixed(1) + " 分", 498, ry);
      ctx.textAlign = "left";
    }

    drawPosterRoundRect(ctx, 552, 1140, 464, 248, 22);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.fillStyle = "#0284c7";
    ctx.font = "800 26px PingFang SC, Microsoft YaHei, sans-serif";
    ctx.fillText("体委训练建议与补测提示", 582, 1184);

    ctx.fillStyle = "#334155";
    ctx.font = "600 21px PingFang SC, Microsoft YaHei, sans-serif";
    var failMsg = stats.failCount > 0
      ? "待补测重点关注：" + stats.failCount + " 名同学总分低于 60"
      : "全班全员达标！无不及格同学";
    ctx.fillText(failMsg, 582, 1238);
    if (stats.weakestItem) {
      ctx.fillText("班级短板项目：" + stats.weakestItem.name, 582, 1284);
      ctx.fillStyle = "#64748b";
      ctx.font = "600 19px PingFang SC, Microsoft YaHei, sans-serif";
      ctx.fillText("建议集中加练该项（当前均分 " + stats.weakestItem.avgBaseScore.toFixed(1) + "）", 582, 1326);
    }

    // 底部工具水印与品牌引流署名
    drawPosterRoundRect(ctx, 64, 1414, 952, 108, 18);
    ctx.fillStyle = "#e6eff8";
    ctx.fill();

    ctx.textAlign = "center";
    ctx.fillStyle = "#0f172a";
    ctx.font = "800 21px PingFang SC, Microsoft YaHei, sans-serif";
    ctx.fillText("体测智算 Pro · 出品：【你的小红书昵称】 · 2014修订国标大学组", W / 2, 1452);

    ctx.fillStyle = "#0369a1";
    ctx.font = "700 19px PingFang SC, Microsoft YaHei, sans-serif";
    ctx.fillText("小红书搜【你的小红书昵称】或闲鱼搜【高校体委体测算分神器】获取同款算分工具与解锁口令", W / 2, 1490);
    ctx.textAlign = "left";

    var dataUrl = canvas.toDataURL("image/png");
    var previewImg = $("posterPreviewImg");
    if (previewImg) {
      previewImg.src = dataUrl;
    }
    return dataUrl;
  }

  /* ==================== 9. 事件绑定与初始化 ==================== */
  function bindBatchAndModals() {
    $("btnFillDemo").addEventListener("click", function () {
      $("batchTextarea").value = DEMO_TEXT;
      updateBatchLineCounter();
      runBatchCalculation(true);
    });

    $("btnClearBatch").addEventListener("click", function () {
      $("batchTextarea").value = "";
      updateBatchLineCounter();
      runBatchCalculation(false);
    });

    $("btnRunBatch").addEventListener("click", function () {
      runBatchCalculation(false);
    });

    $("batchTextarea").addEventListener("input", updateBatchLineCounter);

    $("btnBannerUnlock").addEventListener("click", function () {
      state.pendingActionAfterUnlock = "rerunBatch";
      openUnlockModal("输入体委兑换口令，立即解除 10 人体验限制并查看全班所有学生核算详情。");
    });

    $("licenseBadgeBtn").addEventListener("click", function () {
      if (state.isUnlocked) {
        window.alert("您已激活「全班无限版」，可无限制批量核算全班成绩并导出标准 CSV 成绩单！");
      } else {
        state.pendingActionAfterUnlock = null;
        openUnlockModal();
      }
    });

    $("btnCopyTsv").addEventListener("click", function () {
      if (!state.batchActiveRecords || state.batchActiveRecords.length === 0) {
        showToast("暂无可复制的成绩数据，请先粘贴并核算。", true);
        return;
      }
      var tsvText = Calc.buildTsvText(state.batchActiveRecords);
      var btn = $("btnCopyTsv");
      var labelSpan = btn.querySelector("span");
      copyTextToClipboard(tsvText)
        .then(function () {
          var suffix = state.isFreeTruncated
            ? "（当前为免费预览前 " + state.batchActiveRecords.length + " 人）"
            : "";
          showToast("已复制全班 " + state.batchActiveRecords.length + " 人制表符成绩文本，可直接粘贴至 Excel 或微信！" + suffix);
          if (labelSpan) {
            labelSpan.textContent = "已复制到剪贴板 ✓";
            setTimeout(function () {
              labelSpan.textContent = "一键复制全班成绩文本";
            }, 2200);
          }
        })
        .catch(function () {
          showToast("自动复制受限，请尝试使用标准 CSV 导出或长按表格复制。", true);
        });
    });

    $("btnExportCsv").addEventListener("click", function () {
      if (!state.isUnlocked) {
        state.pendingActionAfterUnlock = "exportCsv";
        openUnlockModal("一键导出标准 CSV/Excel 成绩单为全班无限版功能（带 UTF-8 BOM 防乱码）。输入口令即可永久解锁导出！");
        return;
      }
      downloadBatchCsv();
    });

    // 表格搜索、筛选、排序
    $("tableSearchInput").addEventListener("input", function () {
      state.tableSearch = $("tableSearchInput").value;
      renderResultsTable();
    });

    $("tableFilterGroup").addEventListener("click", function (e) {
      var pill = e.target.closest(".filter-pill");
      if (!pill) return;
      state.tableFilter = pill.getAttribute("data-filter");
      Array.prototype.forEach.call($("tableFilterGroup").querySelectorAll(".filter-pill"), function (el) {
        el.classList.toggle("is-active", el === pill);
      });
      renderResultsTable();
    });

    $("tableSortSelect").addEventListener("change", function () {
      state.tableSort = $("tableSortSelect").value;
      renderResultsTable();
    });

    $("thSortScore").addEventListener("click", function () {
      state.tableSort = state.tableSort === "desc" ? "asc" : "desc";
      $("tableSortSelect").value = state.tableSort;
      renderResultsTable();
    });

    $("resultsTableBody").addEventListener("click", function (e) {
      var tr = e.target.closest("tr[data-row-index]");
      if (!tr) return;
      var rowIndex = parseInt(tr.getAttribute("data-row-index"), 10);
      for (var i = 0; i < state.batchActiveRecords.length; i++) {
        if (state.batchActiveRecords[i].rowIndex === rowIndex) {
          openDetailModal(state.batchActiveRecords[i]);
          break;
        }
      }
    });

    // 弹窗关闭控制
    $("btnCloseDetailModal").addEventListener("click", closeDetailModal);
    $("detailModal").addEventListener("click", function (e) {
      if (e.target === $("detailModal")) closeDetailModal();
    });

    $("btnCloseUnlockModal").addEventListener("click", closeUnlockModal);
    $("btnKeepFreeTrial").addEventListener("click", closeUnlockModal);
    $("unlockModal").addEventListener("click", function (e) {
      if (e.target === $("unlockModal")) closeUnlockModal();
    });
    $("unlockForm").addEventListener("submit", handleUnlockSubmit);

    // 战报海报弹窗控制
    $("btnGeneratePoster").addEventListener("click", function () {
      renderClassPoster();
      $("posterModal").classList.remove("is-hidden");
    });
    $("btnRegeneratePoster").addEventListener("click", renderClassPoster);
    $("btnDownloadPoster").addEventListener("click", function () {
      var url = renderClassPoster();
      if (!url) return;
      var a = document.createElement("a");
      a.href = url;
      a.download = "班级体测大数据战报_" + new Date().toISOString().slice(0, 10) + ".png";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      showToast("已触发高清 PNG 战报下载（微信内可长按预览图保存）");
    });
    $("btnClosePosterModal").addEventListener("click", function () {
      $("posterModal").classList.add("is-hidden");
    });
    $("posterModal").addEventListener("click", function (e) {
      if (e.target === $("posterModal")) $("posterModal").classList.add("is-hidden");
    });

    // ESC 快捷键关闭弹窗
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        closeDetailModal();
        closeUnlockModal();
        $("posterModal").classList.add("is-hidden");
      }
    });
  }

  function init() {
    updateLicenseUI();

    $("tabBtnSingle").addEventListener("click", function () { switchTab("single"); });
    $("tabBtnBatch").addEventListener("click", function () { switchTab("batch"); });

    bindSingleControls();
    bindBatchAndModals();
    bindChartHoverTooltips();

    syncSingleRangesByGender();
    writeSingleInputsFromState();
    recalculateSingle();

    var resizeTimer = null;
    window.addEventListener("resize", function () {
      if (state.activeTab !== "batch" || !state.batchStats) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(renderAllCharts, 120);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
