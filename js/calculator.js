/**
 * 高校体测成绩核心算分与解析引擎
 * 支持单人实时核算、批量文本容错解析、单项差距分析、班级统计及带 BOM 的 CSV 导出
 */
(function (globalScope) {
  "use strict";

  var STANDARDS = globalScope.FITNESS_STANDARDS;
  if (!STANDARDS && typeof require === "function") {
    STANDARDS = require("./standards.js").FITNESS_STANDARDS;
  }

  var ITEM_ORDER = [
    "bmi",
    "vitalCapacity",
    "run50",
    "sitAndReach",
    "standingLongJump",
    "strength",
    "endurance"
  ];

  var ITEM_NAMES = {
    bmi: "身体质量指数(BMI)",
    vitalCapacity: "肺活量",
    run50: "50米跑",
    sitAndReach: "坐位体前屈",
    standingLongJump: "立定跳远",
    strength: "引体向上/仰卧起坐",
    endurance: "1000米/800米跑"
  };

  function roundTo(num, decimals) {
    var factor = Math.pow(10, decimals);
    return Math.round((num + (num >= 0 ? 1e-9 : -1e-9)) * factor) / factor;
  }

  function toAscii(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/[０-９]/g, function (ch) {
        return String.fromCharCode(ch.charCodeAt(0) - 0xfee0);
      })
      .replace(/：/g, ":")
      .replace(/．/g, ".")
      .replace(/[＇’‘′]/g, "'")
      .replace(/[＂”“″]/g, '"')
      .replace(/－/g, "-")
      .trim();
  }

  /**
   * 强容错数值清洗（剥离常见单位如 cm/kg/ml/次/秒/s）
   */
  function parseNumeric(raw, unitPattern) {
    var s = toAscii(raw);
    if (!s) return NaN;
    if (unitPattern) {
      s = s.replace(unitPattern, "").trim();
    }
    if (!/^[-+]?\d+(?:\.\d+)?$/.test(s)) {
      return NaN;
    }
    return parseFloat(s);
  }

  /**
   * 强容错时间解析器：将 3'38"、3:52、4分15秒、245 等统一清洗为秒数
   * @param {string|number} raw
   * @returns {number} 秒数，无法解析返回 NaN
   */
  function parseTimeToSeconds(raw) {
    if (typeof raw === "number") {
      return isFinite(raw) && raw > 0 ? roundTo(raw, 2) : NaN;
    }
    var s = toAscii(raw);
    if (!s) return NaN;

    // 去除常见中文描述中的多余空格，如 "4 分 15 秒" -> "4分15秒"
    s = s
      .replace(/\s+/g, "")
      .replace(/['’′]{2}/g, '"')
      .replace(/秒钟?/g, "秒")
      .replace(/分钟?/g, "分");

    // 1. 匹配分+秒符号格式: 3'38", 3'38, 3:52, 3:08.5
    var matchClock = s.match(/^(\d+)[':](\d+(?:\.\d+)?)"?$/);
    if (matchClock) {
      var mins = parseInt(matchClock[1], 10);
      var secs = parseFloat(matchClock[2]);
      if (secs >= 60) return NaN;
      return roundTo(mins * 60 + secs, 2);
    }

    // 2. 匹配中文/英文单位格式: 4分15秒, 4分15, 4分, 4m15s, 4min15s
    var matchMinUnit = s.match(/^(\d+(?:\.\d+)?)(?:分|min|m)(?:(\d+(?:\.\d+)?)(?:秒|sec|s)?)?$/i);
    if (matchMinUnit) {
      var mVal = parseFloat(matchMinUnit[1]);
      var sVal = matchMinUnit[2] !== undefined ? parseFloat(matchMinUnit[2]) : 0;
      if (sVal >= 60) return NaN;
      return roundTo(mVal * 60 + sVal, 2);
    }

    // 3. 匹配纯秒格式: 245, 245s, 245秒, 197.5
    var matchSecOnly = s.match(/^(\d+(?:\.\d+)?)(?:秒|sec|s)?$/i);
    if (matchSecOnly) {
      var totalSec = parseFloat(matchSecOnly[1]);
      return totalSec > 0 ? roundTo(totalSec, 2) : NaN;
    }

    return NaN;
  }

  /**
   * 50米跑时间清洗（兼容 6.6、6.6s、6.6秒、6"6）
   */
  function parseSprintSeconds(raw) {
    if (typeof raw === "number") {
      return isFinite(raw) && raw > 0 ? roundTo(raw, 2) : NaN;
    }
    var s = toAscii(raw).replace(/\s+/g, "");
    if (!s) return NaN;
    var quoteMatch = s.match(/^(\d+)"(\d+)$/);
    if (quoteMatch) {
      return parseFloat(quoteMatch[1] + "." + quoteMatch[2]);
    }
    s = s.replace(/(?:秒|sec|s)$/i, "");
    if (!/^\d+(?:\.\d+)?$/.test(s)) return NaN;
    var val = parseFloat(s);
    return val > 0 ? roundTo(val, 2) : NaN;
  }

  function formatSecondsToClock(totalSeconds) {
    if (!isFinite(totalSeconds) || totalSeconds <= 0) return "--";
    var mins = Math.floor(totalSeconds / 60);
    var secs = roundTo(totalSeconds - mins * 60, 1);
    if (secs >= 60) {
      mins += 1;
      secs = 0;
    }
    var secStr = secs < 10 ? "0" + secs : String(secs);
    // 去掉整数秒的小数部分显示
    if (Number.isInteger(secs)) {
      secStr = secs < 10 ? "0" + secs : String(secs);
    }
    return mins + "'" + secStr + '"';
  }

  function normalizeGender(raw) {
    var s = toAscii(raw).toLowerCase();
    if (s === "男" || s === "male" || s === "m" || s === "1" || s === "男生") return "male";
    if (s === "女" || s === "female" || s === "f" || s === "2" || s === "女生") return "female";
    return null;
  }

  function normalizeGrade(raw) {
    var s = toAscii(raw).toLowerCase();
    if (s === "1" || s === "大一" || s === "一年级" || s === "大学一年级") return 1;
    if (s === "2" || s === "大二" || s === "二年级" || s === "大学二年级") return 2;
    if (s === "3" || s === "大三" || s === "三年级" || s === "大学三年级") return 3;
    if (s === "4" || s === "大四" || s === "四年级" || s === "大学四年级" || s === "5" || s === "大五") return 4;
    return null;
  }

  function getGroupKey(gender, grade) {
    var g = normalizeGender(gender);
    var gr = normalizeGrade(grade);
    if (!g || !gr) return null;
    return g + "_" + (gr <= 2 ? "1_2" : "3_4");
  }

  function formatGradeText(grade) {
    var gr = normalizeGrade(grade);
    var map = { 1: "大一", 2: "大二", 3: "大三", 4: "大四" };
    return map[gr] || "大一";
  }

  /**
   * 评估 BMI 单项得分与距离正常标准差距
   */
  function evaluateBmi(heightCm, weightKg, bmiSpec) {
    var hMeter = heightCm / 100;
    var rawBmi = weightKg / (hMeter * hMeter);
    var bmi = roundTo(rawBmi, STANDARDS.meta.bmiRounding || 1);

    var score = bmiSpec.obese.score;
    var statusLabel = bmiSpec.obese.label;
    var category = "obese";
    var gapText = "";

    if (bmi <= bmiSpec.low.max + 1e-6) {
      score = bmiSpec.low.score;
      statusLabel = bmiSpec.low.label;
      category = "low";
      var needGainBmi = roundTo(bmiSpec.normal.min - bmi, 1);
      var targetWeightLow = roundTo(bmiSpec.normal.min * hMeter * hMeter, 1);
      var addKg = roundTo(Math.max(0.1, targetWeightLow - weightKg), 1);
      gapText = "距正常区间(≥" + bmiSpec.normal.min + ")差 " + needGainBmi + "（约增重 " + addKg + "kg 可拿100分）";
    } else if (bmi <= bmiSpec.normal.max + 1e-6) {
      score = bmiSpec.normal.score;
      statusLabel = bmiSpec.normal.label;
      category = "normal";
      gapText = "已达满分标准（正常范围 " + bmiSpec.normal.min + "~" + bmiSpec.normal.max + "）";
    } else if (bmi <= bmiSpec.overweight.max + 1e-6) {
      score = bmiSpec.overweight.score;
      statusLabel = bmiSpec.overweight.label;
      category = "overweight";
      var needDropBmi = roundTo(bmi - bmiSpec.normal.max, 1);
      var targetWeightHigh = roundTo(bmiSpec.normal.max * hMeter * hMeter, 1);
      var dropKg = roundTo(Math.max(0.1, weightKg - targetWeightHigh), 1);
      gapText = "距正常区间(≤" + bmiSpec.normal.max + ")高出 " + needDropBmi + "（约减重 " + dropKg + "kg 可拿100分）";
    } else {
      score = bmiSpec.obese.score;
      statusLabel = bmiSpec.obese.label;
      category = "obese";
      var needDropObese = roundTo(bmi - bmiSpec.overweight.max, 1);
      var targetWeightOver = roundTo(bmiSpec.overweight.max * hMeter * hMeter, 1);
      var dropKgOver = roundTo(Math.max(0.1, weightKg - targetWeightOver), 1);
      gapText = "距超重80分档(≤" + bmiSpec.overweight.max + ")高出 " + needDropObese + "（约减重 " + dropKgOver + "kg 升至80分）";
    }

    return {
      key: "bmi",
      name: "BMI指数",
      rawValue: bmi,
      displayValue: bmi.toFixed(1) + " (" + statusLabel + ")",
      unit: bmiSpec.unit,
      weight: bmiSpec.weight,
      baseScore: score,
      bonusScore: 0,
      weightedScore: roundTo(score * bmiSpec.weight, 4),
      statusLabel: statusLabel,
      category: category,
      gapText: gapText
    };
  }

  /**
   * 评估阶梯项目（肺活量、50米、坐位体前屈、立定跳远、引体/仰卧、长跑）
   */
  function evaluateLevelItem(itemKey, itemName, value, itemSpec, bonusSpec, displayValueFormatter) {
    var levels = itemSpec.levels;
    var isHigherBetter = itemSpec.direction === "higher";
    var matchedIndex = -1;
    var baseScore = STANDARDS.meta.belowLowestLevelScore || 0;

    for (var i = 0; i < levels.length; i++) {
      var levelScore = levels[i][0];
      var threshold = levels[i][1];
      if (isHigherBetter) {
        if (value >= threshold - 1e-6) {
          baseScore = levelScore;
          matchedIndex = i;
          break;
        }
      } else {
        if (value <= threshold + 1e-6) {
          baseScore = levelScore;
          matchedIndex = i;
          break;
        }
      }
    }

    // 附加分计算（仅力量与耐力）
    var bonusScore = 0;
    var nextBonusInfo = null;
    if (bonusSpec) {
      if (bonusSpec.baseValue !== undefined) {
        var extraCount = value - bonusSpec.baseValue;
        if (extraCount > 0) {
          for (var b1 = bonusSpec.levels.length - 1; b1 >= 0; b1--) {
            if (extraCount >= bonusSpec.levels[b1][1] - 1e-6) {
              bonusScore = bonusSpec.levels[b1][0];
              break;
            }
          }
        }
        if (baseScore === 100 && bonusScore < STANDARDS.bonus.maxPerItem) {
          for (var nb1 = 0; nb1 < bonusSpec.levels.length; nb1++) {
            var targetTotalVal = bonusSpec.baseValue + bonusSpec.levels[nb1][1];
            if (value < targetTotalVal - 1e-6) {
              nextBonusInfo = {
                bonusPts: bonusSpec.levels[nb1][0],
                targetVal: targetTotalVal,
                diff: roundTo(targetTotalVal - value, 1)
              };
              break;
            }
          }
        }
      } else if (bonusSpec.baseSeconds !== undefined) {
        var fasterSec = bonusSpec.baseSeconds - value;
        if (fasterSec > 0) {
          for (var b2 = bonusSpec.levels.length - 1; b2 >= 0; b2--) {
            if (fasterSec >= bonusSpec.levels[b2][1] - 1e-6) {
              bonusScore = bonusSpec.levels[b2][0];
              break;
            }
          }
        }
        if (baseScore === 100 && bonusScore < STANDARDS.bonus.maxPerItem) {
          for (var nb2 = 0; nb2 < bonusSpec.levels.length; nb2++) {
            var targetTime = bonusSpec.baseSeconds - bonusSpec.levels[nb2][1];
            if (value > targetTime + 1e-6) {
              nextBonusInfo = {
                bonusPts: bonusSpec.levels[nb2][0],
                targetVal: targetTime,
                diff: roundTo(value - targetTime, 1)
              };
              break;
            }
          }
        }
      }
      bonusScore = Math.min(STANDARDS.bonus.maxPerItem, bonusScore);
    }

    // 距离下一档标准的差距文案
    var gapText = "";
    var unitLabel = itemSpec.unit === "s" ? "秒" : itemSpec.unit;

    if (matchedIndex === 0) {
      if (bonusSpec) {
        if (bonusScore >= STANDARDS.bonus.maxPerItem) {
          gapText = "已获满级基础100分 + 满额附加分 +" + bonusScore + " 分";
        } else if (nextBonusInfo) {
          if (bonusSpec.baseSeconds !== undefined) {
            gapText = "已达100分（当前+" + bonusScore + "分）；再快 " + nextBonusInfo.diff + "秒（达 " + formatSecondsToClock(nextBonusInfo.targetVal) + "）可获 +" + nextBonusInfo.bonusPts + " 附加分";
          } else {
            gapText = "已达100分（当前+" + bonusScore + "分）；再多 " + nextBonusInfo.diff + unitLabel + "（达 " + nextBonusInfo.targetVal + unitLabel + "）可获 +" + nextBonusInfo.bonusPts + " 附加分";
          }
        }
      } else {
        gapText = "已达该项最高 100 分标准";
      }
    } else {
      var nextIdx = matchedIndex === -1 ? levels.length - 1 : matchedIndex - 1;
      var nextScore = levels[nextIdx][0];
      var nextThreshold = levels[nextIdx][1];
      var diffVal = isHigherBetter
        ? roundTo(nextThreshold - value, 2)
        : roundTo(value - nextThreshold, 2);

      var nextThreshDisplay = itemSpec.unit === "s" && itemKey === "endurance"
        ? formatSecondsToClock(nextThreshold) + "/" + nextThreshold + "秒"
        : nextThreshold + unitLabel;

      var actionWord = isHigherBetter ? "还差 " : "还需快 ";
      gapText = "距 " + nextScore + " 分（" + nextThreshDisplay + "）" + actionWord + diffVal + unitLabel;

      // 若当前低于60分，附带距离及格线（60分）的提示
      if (baseScore < 60) {
        var passLevel = null;
        for (var p = 0; p < levels.length; p++) {
          if (levels[p][0] === 60) {
            passLevel = levels[p];
            break;
          }
        }
        if (passLevel && passLevel[0] !== nextScore) {
          var passDiff = isHigherBetter
            ? roundTo(passLevel[1] - value, 2)
            : roundTo(value - passLevel[1], 2);
          var passThreshDisp = itemKey === "endurance"
            ? formatSecondsToClock(passLevel[1])
            : passLevel[1] + unitLabel;
          gapText += "；距及格60分（" + passThreshDisp + "）" + (isHigherBetter ? "差 " : "慢 ") + passDiff + unitLabel;
        }
      }
    }

    return {
      key: itemKey,
      name: itemName,
      rawValue: value,
      displayValue: displayValueFormatter ? displayValueFormatter(value) : (value + " " + unitLabel),
      unit: itemSpec.unit,
      weight: itemSpec.weight,
      baseScore: baseScore,
      bonusScore: bonusScore,
      weightedScore: roundTo(baseScore * itemSpec.weight, 4),
      gapText: gapText
    };
  }

  /**
   * 核算单个学生的完整体测成绩
   */
  function calculateStudentScore(input) {
    var gender = normalizeGender(input.gender);
    var grade = normalizeGrade(input.grade);
    var groupKey = getGroupKey(gender, grade);
    if (!groupKey || !STANDARDS.groups[groupKey]) {
      throw new Error("无效的性别或年级: " + input.gender + " / " + input.grade);
    }

    var groupSpec = STANDARDS.groups[groupKey];
    var bonusGroupSpec = STANDARDS.bonus[groupKey];

    var heightCm = Number(input.heightCm);
    var weightKg = Number(input.weightKg);
    var vitalCapacity = Number(input.vitalCapacity);
    var run50 = typeof input.run50 === "number" ? input.run50 : parseSprintSeconds(input.run50);
    var sitAndReach = Number(input.sitAndReach);
    var standingLongJump = Number(input.standingLongJump);
    var strength = Number(input.strength);
    var enduranceSec = typeof input.enduranceSec === "number"
      ? input.enduranceSec
      : parseTimeToSeconds(input.endurance);

    var numericChecks = [
      { label: "身高", val: heightCm, min: 100, max: 250 },
      { label: "体重", val: weightKg, min: 25, max: 220 },
      { label: "肺活量", val: vitalCapacity, min: 300, max: 12000 },
      { label: "50米跑", val: run50, min: 4.5, max: 25 },
      { label: "坐位体前屈", val: sitAndReach, min: -30, max: 50 },
      { label: "立定跳远", val: standingLongJump, min: 50, max: 400 },
      { label: groupSpec.strength.label, val: strength, min: 0, max: 150 },
      { label: groupSpec.endurance.label, val: enduranceSec, min: 60, max: 900 }
    ];

    for (var c = 0; c < numericChecks.length; c++) {
      var chk = numericChecks[c];
      if (!isFinite(chk.val) || chk.val < chk.min || chk.val > chk.max) {
        throw new Error(chk.label + "数值异常（需在 " + chk.min + "~" + chk.max + " 范围内）");
      }
    }

    var bmiItem = evaluateBmi(heightCm, weightKg, groupSpec.bmi);
    var vcItem = evaluateLevelItem(
      "vitalCapacity",
      "肺活量",
      vitalCapacity,
      groupSpec.vitalCapacity,
      null,
      function (v) { return Math.round(v) + " ml"; }
    );
    var run50Item = evaluateLevelItem(
      "run50",
      "50米跑",
      run50,
      groupSpec.run50,
      null,
      function (v) { return v.toFixed(1).replace(/\.0$/, ".0") + " 秒"; }
    );
    var sitReachItem = evaluateLevelItem(
      "sitAndReach",
      "坐位体前屈",
      sitAndReach,
      groupSpec.sitAndReach,
      null,
      function (v) { return roundTo(v, 1) + " cm"; }
    );
    var jumpItem = evaluateLevelItem(
      "standingLongJump",
      "立定跳远",
      standingLongJump,
      groupSpec.standingLongJump,
      null,
      function (v) { return Math.round(v) + " cm"; }
    );
    var strengthItem = evaluateLevelItem(
      "strength",
      groupSpec.strength.label,
      strength,
      groupSpec.strength,
      bonusGroupSpec.strength,
      function (v) { return Math.round(v) + " 次"; }
    );
    var enduranceItem = evaluateLevelItem(
      "endurance",
      groupSpec.endurance.label,
      enduranceSec,
      groupSpec.endurance,
      bonusGroupSpec.endurance,
      function (v) { return formatSecondsToClock(v) + " (" + v + "s)"; }
    );

    var items = {
      bmi: bmiItem,
      vitalCapacity: vcItem,
      run50: run50Item,
      sitAndReach: sitReachItem,
      standingLongJump: jumpItem,
      strength: strengthItem,
      endurance: enduranceItem
    };

    var standardScoreRaw =
      bmiItem.weightedScore +
      vcItem.weightedScore +
      run50Item.weightedScore +
      sitReachItem.weightedScore +
      jumpItem.weightedScore +
      strengthItem.weightedScore +
      enduranceItem.weightedScore;

    var standardScore = roundTo(standardScoreRaw, 2);
    var bonusTotal = Math.min(
      STANDARDS.bonus.maxTotal,
      strengthItem.bonusScore + enduranceItem.bonusScore
    );
    var totalScore = roundTo(standardScoreRaw + bonusTotal, 1);

    var gradeLabel = "不及格";
    var gradeRules = STANDARDS.meta.gradeRules;
    for (var r = 0; r < gradeRules.length; r++) {
      if (totalScore >= gradeRules[r].min - 1e-9) {
        gradeLabel = gradeRules[r].label;
        break;
      }
    }

    var overallGapText = "";
    if (totalScore >= 90) {
      overallGapText = totalScore >= 120
        ? "已达成国家体测理论满分 120.0 分"
        : "已达优秀等级，附加分还可继续冲刺至 120.0 分";
    } else if (totalScore >= 80) {
      overallGapText = "距「优秀」(90.0分) 还差 " + roundTo(90 - totalScore, 1).toFixed(1) + " 分";
    } else if (totalScore >= 60) {
      overallGapText = "距「良好」(80.0分) 还差 " + roundTo(80 - totalScore, 1).toFixed(1) + " 分";
    } else {
      overallGapText = "距「及格」(60.0分) 还差 " + roundTo(60 - totalScore, 1).toFixed(1) + " 分";
    }

    return {
      studentId: input.studentId ? String(input.studentId).trim() : "--",
      name: input.name ? String(input.name).trim() : "未命名",
      gender: gender,
      genderText: gender === "male" ? "男" : "女",
      grade: grade,
      gradeText: formatGradeText(grade),
      groupKey: groupKey,
      groupLabel: groupSpec.label,
      heightCm: heightCm,
      weightKg: weightKg,
      raw: {
        vitalCapacity: vitalCapacity,
        run50: run50,
        sitAndReach: sitAndReach,
        standingLongJump: standingLongJump,
        strength: strength,
        enduranceSec: enduranceSec,
        enduranceDisplay: formatSecondsToClock(enduranceSec)
      },
      items: items,
      itemList: ITEM_ORDER.map(function (k) { return items[k]; }),
      standardScore: standardScore,
      bonusScore: bonusTotal,
      totalScore: totalScore,
      gradeLabel: gradeLabel,
      overallGapText: overallGapText
    };
  }

  function isHeaderLine(line) {
    return /学号|姓名|肺活量|立定跳远|坐位体前屈|体前屈/.test(line);
  }

  /**
   * 清洗单行微信接龙/Excel复制文本
   */
  function tokenizeLine(rawLine) {
    var line = toAscii(rawLine);
    // 清理微信接龙序号前缀，如 "1. "、"2、"、"3) "
    line = line.replace(/^\s*\d{1,3}[.、)\]]\s+/, "");
    // 合并中文时间中的多余空格，如 "4 分 15 秒" -> "4分15秒"
    line = line.replace(/(\d+)\s*分\s*(\d+(?:\.\d+)?)\s*秒?/g, "$1分$2秒");
    line = line.replace(/(\d+)\s*'\s*(\d+(?:\.\d+)?)\s*"?/g, '$1\'$2"');
    // 统一分隔符：Tab、中文逗号、英文逗号、分号、竖线、多个空格
    return line
      .split(/[\t,，;|｜\s]+/)
      .map(function (t) { return t.trim(); })
      .filter(function (t) { return t.length > 0; });
  }

  /**
   * 批量文本解析器
   * 支持格式：学号 姓名 性别 年级 身高(cm) 体重(kg) 肺活量 50米 坐位体前屈 立定跳远 引体/仰卧 1000米/800米
   * 兼容缺省学号的 11 列微信接龙格式
   */
  function parseBatchText(text) {
    var lines = String(text || "").split(/\r?\n/);
    var records = [];
    var errors = [];
    var skippedHeaders = 0;
    var nonEmptyLines = 0;

    for (var i = 0; i < lines.length; i++) {
      var rawLine = lines[i].trim();
      if (!rawLine) continue;
      nonEmptyLines++;

      if (isHeaderLine(rawLine)) {
        skippedHeaders++;
        continue;
      }

      var tokens = tokenizeLine(rawLine);
      var rowObj = null;

      if (tokens.length >= 12) {
        rowObj = {
          studentId: tokens[0],
          name: tokens[1],
          gender: tokens[2],
          grade: tokens[3],
          heightRaw: tokens[4],
          weightRaw: tokens[5],
          vcRaw: tokens[6],
          run50Raw: tokens[7],
          sitReachRaw: tokens[8],
          jumpRaw: tokens[9],
          strengthRaw: tokens[10],
          enduranceRaw: tokens[11]
        };
      } else if (tokens.length === 11 && normalizeGender(tokens[1])) {
        rowObj = {
          studentId: "--",
          name: tokens[0],
          gender: tokens[1],
          grade: tokens[2],
          heightRaw: tokens[3],
          weightRaw: tokens[4],
          vcRaw: tokens[5],
          run50Raw: tokens[6],
          sitReachRaw: tokens[7],
          jumpRaw: tokens[8],
          strengthRaw: tokens[9],
          enduranceRaw: tokens[10]
        };
      } else {
        errors.push({
          lineNumber: i + 1,
          rawLine: rawLine,
          reason: "列数不足（识别到 " + tokens.length + " 列，标准需 12 列：学号 姓名 性别 年级 身高 体重 肺活量 50米 体前屈 跳远 引体/仰卧 长跑）"
        });
        continue;
      }

      try {
        var parsedInput = {
          studentId: rowObj.studentId,
          name: rowObj.name,
          gender: rowObj.gender,
          grade: rowObj.grade,
          heightCm: parseNumeric(rowObj.heightRaw, /cm$/i),
          weightKg: parseNumeric(rowObj.weightRaw, /kg$/i),
          vitalCapacity: parseNumeric(rowObj.vcRaw, /ml$/i),
          run50: parseSprintSeconds(rowObj.run50Raw),
          sitAndReach: parseNumeric(rowObj.sitReachRaw, /cm$/i),
          standingLongJump: parseNumeric(rowObj.jumpRaw, /cm$/i),
          strength: parseNumeric(rowObj.strengthRaw, /[次个]$/),
          enduranceSec: parseTimeToSeconds(rowObj.enduranceRaw)
        };

        if (!normalizeGender(parsedInput.gender)) {
          throw new Error("无法识别性别「" + rowObj.gender + "」（请填 男/女）");
        }
        if (!normalizeGrade(parsedInput.grade)) {
          throw new Error("无法识别年级「" + rowObj.grade + "」（请填 大一~大四 或 1~4）");
        }
        if (!isFinite(parsedInput.enduranceSec)) {
          throw new Error("长跑成绩「" + rowObj.enduranceRaw + "」格式无法解析");
        }

        var scored = calculateStudentScore(parsedInput);
        scored.rowIndex = records.length + 1;
        records.push(scored);
      } catch (err) {
        errors.push({
          lineNumber: i + 1,
          rawLine: rawLine,
          reason: err && err.message ? err.message : "数据格式解析失败"
        });
      }
    }

    return {
      records: records,
      errors: errors,
      skippedHeaders: skippedHeaders,
      totalNonEmptyLines: nonEmptyLines
    };
  }

  /**
   * 统计班级整体指标及各单项平均得分率
   */
  function computeClassStats(results) {
    var count = results.length;
    var gradeCounts = { "优秀": 0, "良好": 0, "及格": 0, "不及格": 0 };

    if (count === 0) {
      return {
        count: 0,
        avgTotalScore: 0,
        avgStandardScore: 0,
        avgBonusScore: 0,
        maxTotalScore: 0,
        minTotalScore: 0,
        gradeCounts: gradeCounts,
        excellentRate: 0,
        goodRate: 0,
        passCount: 0,
        passRate: 0,
        failCount: 0,
        itemAvgScores: ITEM_ORDER.map(function (k) {
          return { key: k, name: ITEM_NAMES[k], avgBaseScore: 0, avgWeightedScore: 0, passRate: 0 };
        }),
        weakestItem: null,
        strongestItem: null
      };
    }

    var totalSum = 0;
    var stdSum = 0;
    var bonusSum = 0;
    var maxScore = -Infinity;
    var minScore = Infinity;

    var itemSums = {};
    var itemWeightedSums = {};
    var itemPassCounts = {};
    ITEM_ORDER.forEach(function (k) {
      itemSums[k] = 0;
      itemWeightedSums[k] = 0;
      itemPassCounts[k] = 0;
    });

    for (var i = 0; i < count; i++) {
      var st = results[i];
      totalSum += st.totalScore;
      stdSum += st.standardScore;
      bonusSum += st.bonusScore;
      if (st.totalScore > maxScore) maxScore = st.totalScore;
      if (st.totalScore < minScore) minScore = st.totalScore;

      if (gradeCounts[st.gradeLabel] !== undefined) {
        gradeCounts[st.gradeLabel]++;
      }

      for (var j = 0; j < ITEM_ORDER.length; j++) {
        var key = ITEM_ORDER[j];
        var item = st.items[key];
        itemSums[key] += item.baseScore;
        itemWeightedSums[key] += item.weightedScore;
        if (item.baseScore >= 60) {
          itemPassCounts[key]++;
        }
      }
    }

    var passCount = gradeCounts["优秀"] + gradeCounts["良好"] + gradeCounts["及格"];
    var itemAvgScores = ITEM_ORDER.map(function (k) {
      return {
        key: k,
        name: ITEM_NAMES[k],
        avgBaseScore: roundTo(itemSums[k] / count, 1),
        avgWeightedScore: roundTo(itemWeightedSums[k] / count, 2),
        passRate: roundTo((itemPassCounts[k] / count) * 100, 1)
      };
    });

    var sortedItems = itemAvgScores.slice().sort(function (a, b) {
      return a.avgBaseScore - b.avgBaseScore;
    });

    return {
      count: count,
      avgTotalScore: roundTo(totalSum / count, 1),
      avgStandardScore: roundTo(stdSum / count, 1),
      avgBonusScore: roundTo(bonusSum / count, 1),
      maxTotalScore: roundTo(maxScore, 1),
      minTotalScore: roundTo(minScore, 1),
      gradeCounts: gradeCounts,
      excellentRate: roundTo((gradeCounts["优秀"] / count) * 100, 1),
      goodRate: roundTo((gradeCounts["良好"] / count) * 100, 1),
      passCount: passCount,
      passRate: roundTo((passCount / count) * 100, 1),
      failCount: gradeCounts["不及格"],
      itemAvgScores: itemAvgScores,
      weakestItem: sortedItems[0],
      strongestItem: sortedItems[sortedItems.length - 1]
    };
  }

  function escapeCsvCell(val) {
    var str = val === null || val === undefined ? "" : String(val);
    if (/[",\r\n]/.test(str)) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  /**
   * 生成带 UTF-8 BOM 的标准成绩单 CSV 文本
   */
  function buildCsvContent(results) {
    var headers = [
      "学号", "姓名", "性别", "年级", "评分标准组",
      "身高(cm)", "体重(kg)", "BMI", "BMI状态", "BMI得分",
      "肺活量(ml)", "肺活量得分",
      "50米(秒)", "50米得分",
      "坐位体前屈(cm)", "坐位体前屈得分",
      "立定跳远(cm)", "立定跳远得分",
      "引体/仰卧(次)", "力量得分", "力量附加分",
      "1000米/800米", "耐力(秒)", "耐力得分", "耐力附加分",
      "标准分(满分100)", "附加分合计(满分20)", "最终总分", "体测等级"
    ];

    var rows = [headers.map(escapeCsvCell).join(",")];
    for (var i = 0; i < results.length; i++) {
      var r = results[i];
      var row = [
        r.studentId,
        r.name,
        r.genderText,
        r.gradeText,
        r.groupLabel,
        r.heightCm,
        r.weightKg,
        r.items.bmi.rawValue.toFixed(1),
        r.items.bmi.statusLabel,
        r.items.bmi.baseScore,
        r.raw.vitalCapacity,
        r.items.vitalCapacity.baseScore,
        r.raw.run50,
        r.items.run50.baseScore,
        r.raw.sitAndReach,
        r.items.sitAndReach.baseScore,
        r.raw.standingLongJump,
        r.items.standingLongJump.baseScore,
        r.raw.strength,
        r.items.strength.baseScore,
        r.items.strength.bonusScore,
        r.raw.enduranceDisplay,
        r.raw.enduranceSec,
        r.items.endurance.baseScore,
        r.items.endurance.bonusScore,
        r.standardScore,
        r.bonusScore,
        r.totalScore,
        r.gradeLabel
      ];
      rows.push(row.map(escapeCsvCell).join(","));
    }

    return "\uFEFF" + rows.join("\r\n");
  }

  function sanitizeTsvCell(val) {
    if (val === null || val === undefined) return "";
    return String(val).replace(/[\t\r\n]+/g, " ").trim();
  }

  /**
   * 生成制表符分隔(TSV)的全班成绩文本，方便一键复制粘贴进 Excel 或微信
   */
  function buildTsvText(results) {
    var headers = [
      "学号", "姓名", "性别", "年级", "身高(cm)", "体重(kg)",
      "BMI", "肺活量(ml)", "50米(s)", "坐位体前屈(cm)", "立定跳远(cm)",
      "引体/仰卧(次)", "1000米/800米", "标准分", "附加分", "最终总分", "等级"
    ];
    var lines = [headers.join("\t")];
    for (var i = 0; i < results.length; i++) {
      var r = results[i];
      var row = [
        r.studentId,
        r.name,
        r.genderText,
        r.gradeText,
        r.heightCm,
        r.weightKg,
        r.items.bmi.rawValue.toFixed(1) + "(" + r.items.bmi.statusLabel + ")",
        r.raw.vitalCapacity,
        r.raw.run50,
        r.raw.sitAndReach,
        r.raw.standingLongJump,
        r.raw.strength,
        r.raw.enduranceDisplay,
        r.standardScore,
        r.bonusScore,
        r.totalScore.toFixed(1),
        r.gradeLabel
      ];
      lines.push(row.map(sanitizeTsvCell).join("\t"));
    }
    return lines.join("\n");
  }

  var FitnessCalculator = {
    ITEM_ORDER: ITEM_ORDER,
    ITEM_NAMES: ITEM_NAMES,
    roundTo: roundTo,
    parseTimeToSeconds: parseTimeToSeconds,
    parseSprintSeconds: parseSprintSeconds,
    formatSecondsToClock: formatSecondsToClock,
    normalizeGender: normalizeGender,
    normalizeGrade: normalizeGrade,
    getGroupKey: getGroupKey,
    calculateStudentScore: calculateStudentScore,
    parseBatchText: parseBatchText,
    computeClassStats: computeClassStats,
    buildCsvContent: buildCsvContent,
    buildTsvText: buildTsvText
  };

  globalScope.FitnessCalculator = FitnessCalculator;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = FitnessCalculator;
  }
})(typeof window !== "undefined" ? window : globalThis);
