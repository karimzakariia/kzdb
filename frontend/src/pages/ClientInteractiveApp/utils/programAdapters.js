import { mealTotalsFromItems } from '../../../utils/mealTotals.js';
import { mealTimeForPlan, mealTimesForFastingWindow } from '../../../utils/mealTimes.js';
import { getExerciseDisplayNames } from '../../../utils/exerciseTranslator.js';
import { isCompoundExercise } from '../../../utils/trainingCouplingUtils.js';
import { resolveExerciseNote } from '../../../utils/pdfPlanResolvers.js';

// Food words a meal title may name, each with the spellings an item can carry.
const TITLE_FOODS = [
  /دجاج|فراخ|شاورما/, /أوراك|اوراك|ورك/, /لحم|كفتة|عجل|بقري/, /سمك|أسماك|بلطي|سلمون|بوري|فيليه/,
  /تونة|تونا/, /(^|[\s(]|و|ال)بيض(?!اء|ا)|أومليت|اومليت|شكشوكة/, /جمبري/, /كبدة/, /رومي/, /زبادي/, /قريش/, /شوفان/,
  /أرز|ارز|(^|[\s(]|ال)رز|كبسة/, /مكرونة|باستا|سباجيتي|سباغيتي/, /بطاطس|بطاطا/, /(^|[\s(]|ال)فول|فلافل|طعمية/,
];

/** False when the title still names a food that is no longer on the plate (removed by the coach). */
function titleStillTrue(title, items) {
  const names = (items || []).map((it) => `${it.name_ar || it.name || ''}`);
  if (!title || names.length === 0 || names.some((n) => !/[\u0600-\u06FF]/.test(n))) return true;
  return TITLE_FOODS.every((food) => !food.test(title) || names.some((n) => food.test(n)));
}

export function cleanMealTitle(rawTitle, mealNumber) {
  const num = Number(mealNumber) || 1;
  const standardNames = {
    1: 'وجبة الإفطار',
    2: 'وجبة الغداء',
    3: 'وجبة العشاء',
    4: 'الوجبة الرابعة (سناك)',
    5: 'وجبة خفيفة ثانية'
  };

  const defaultName = standardNames[num] || `الوجبة ${num}`;

  if (!rawTitle || typeof rawTitle !== 'string') {
    return defaultName;
  }

  let cleaned = rawTitle.trim();

  // Replace AI/Robot Cliches with human titles
  cleaned = cleaned.replace(/طبق\s+القوة\s+والأداء\s+العضلي/gi, defaultName);
  cleaned = cleaned.replace(/طبق\s+العشاء\s+المتوازن\s+والمريح\s+للاستشفاء/gi, defaultName);
  cleaned = cleaned.replace(/طبق\s+الأداء\s+لمرضى\s+النقرس/gi, defaultName);
  cleaned = cleaned.replace(/طبق\s+الغداء\s+الاقتصادي\s+المتكامل/gi, defaultName);
  cleaned = cleaned.replace(/طبق\s+الشوفان\s+النباتي\s+الخارق/gi, defaultName);
  cleaned = cleaned.replace(/طبق\s+الأداء\s+النباتي(\s+النقي\s+الآمن)?/gi, defaultName);
  cleaned = cleaned.replace(/طبق\s+العشاء\s+النباتي(\s+المشبع|\s+الخفيف\s+الآمن)?/gi, defaultName);
  cleaned = cleaned.replace(/سفرة\s+الإفطار(\s+المتكاملة)?(\s+الخالية\s+من\s+الجلوتين|\s+الخالية\s+من\s+الألبان|\s+لمرضى\s+النقرس\s+والضغط)?/gi, defaultName);
  cleaned = cleaned.replace(/طبق\s+الأداء\s+والقوة\s+متكامل\s+العناصر/gi, defaultName);
  cleaned = cleaned.replace(/سفرة\s+إفطار\s+ضخمة\s+متعددة\s+مصادر\s+البروتين/gi, defaultName);

  // Remove generic "طبق القوة / طبق الأداء / طبق الوحش / طبق الاستشفاء"
  cleaned = cleaned.replace(/^طبق\s+(القوة|الأداء|الاستشفاء|الطاقة|الوحش|البروتين)\s*/gi, `${defaultName} `);

  // Remove any redundant clinical weight suffixes in title like (وزن الطبق 170 جم)
  cleaned = cleaned.replace(/\s*\([^)]*وزن\s+الطبق[^)]*\)/gi, '');

  return cleaned.trim();
}

export function cleanItemName(rawName) {
  if (!rawName || typeof rawName !== 'string') return 'صنف غذائي';
  let cleaned = rawName.trim();

  // Remove internal developer / macro leak notes like (شريحة إضافية لتغطية البروتين)
  cleaned = cleaned.replace(/\s*\([^)]*(تغطية البروتين|حصة معتدلة|إضافية لتغطية|حجم مثالي)[^)]*\)/gi, '');
  // Remove trailing gram caps like (150 جم)
  cleaned = cleaned.replace(/\s*\(\d+\s*جم\)/gi, '');

  return cleaned.trim();
}

export function adaptProgramToInteractiveMeals(masterProgram) {
  if (!masterProgram) return [];
  const rawNutrition = masterProgram.nutrition || masterProgram.nutrition_program;
  // Item 2: a stored fasting plan whose meals carry no timing gets its
  // times distributed inside its own eating window, never the
  // non-fasting default table (08:30–21:00 against a 16/8 window).
  const fastingWindow = masterProgram.nutrition_program?.targets?.fasting_window
    || masterProgram.nutrition_program?.fasting_window
    || rawNutrition?.targets?.fasting_window
    || null;

  if (masterProgram.nutrition_program && Array.isArray(masterProgram.nutrition_program.culinary_meals) && masterProgram.nutrition_program.culinary_meals.length > 0) {
    const culinaryMeals = masterProgram.nutrition_program.culinary_meals;
    return culinaryMeals.map((cm, cmIdx) => {
      const mealNum = cm.meal_number || cmIdx + 1;
      const storedTitle = cm.recipe_title_ar || cm.meal_name_ar || cm.title || cm.name || '';
      const rawTitle = titleStillTrue(storedTitle, cm.items) ? storedTitle : null;
      return {
        id: cm.id || `m${mealNum}`,
        title: cleanMealTitle(rawTitle, mealNum),
        workout_timing: cm.timing_relation || cm.workout_timing || 'NONE',
        time: cm.timing || mealTimeForPlan(cmIdx, culinaryMeals.length, fastingWindow),
        completed: false,
        // The meal's real totals: the sum of its items (the stored meal macros use other names).
        macros: mealTotalsFromItems(cm.items),
        items: (cm.items || []).map((it, itIdx) => ({
          id: it.id || `i_${cmIdx + 1}_${itIdx + 1}`,
          code: it.food_code || it.code,
          name: cleanItemName(it.name_ar || it.name || it.name_en || 'صنف غذائي'),
          amount: Number(it.portion_g || it.amount || 100),
          unit: it.unit || 'جم',
          p: Number((it.protein_g ?? it.p ?? 0).toFixed ? (it.protein_g ?? it.p ?? 0).toFixed(1) : (it.protein_g ?? it.p ?? 0)),
          c: Number((it.carb_g ?? it.c ?? 0).toFixed ? (it.carb_g ?? it.c ?? 0).toFixed(1) : (it.carb_g ?? it.c ?? 0)),
          f: Number((it.fat_g ?? it.f ?? 0).toFixed ? (it.fat_g ?? it.f ?? 0).toFixed(1) : (it.fat_g ?? it.f ?? 0)),
          cal: Math.round(it.calories_kcal ?? it.cal ?? 0),
          category: it.category || 'MAIN',
          taste_profile: it.taste_profile,
          // P0-A8: allergy content flags carried from the served payload
          // (server-annotated); missing on older cached meals, never invented.
          allergy_flags: Array.isArray(it.allergy_flags) ? it.allergy_flags : [],
          low_lactose: it.low_lactose === true,
          // Logistics: carried from the served payload (server-annotated);
          // null on older cached meals and on items with no known values.
          logistics: it.logistics && typeof it.logistics === 'object' ? it.logistics : null
        }))
      };
    });
  }

  // B26-C9: the legacy fallback is served WITHOUT a version label. It used
  // to tag every meal source 'legacy' so the tab could warn that the meals
  // "may differ from the current approved plan" — but the tab only ever
  // shows the ACTIVE program (the hook gates on APPROVED/PUBLISHED), so the
  // displayed meals ARE the current approved plan's meals in either stored
  // shape. A pre-fix plan stored in the legacy shape is still the one
  // approved plan; the warning was false in every case it could fire (the
  // live re-test found it on the approved trial plan) and is gone. The
  // branch itself stays: pre-fix programs must still display their meals.
  if (rawNutrition?.meals && Array.isArray(rawNutrition.meals) && rawNutrition.meals.length > 0) {
    const fastingTimes = mealTimesForFastingWindow(fastingWindow, rawNutrition.meals.length);
    return rawNutrition.meals.map((m, mIdx) => {
      const mealNum = mIdx + 1;
      const rawTitle = m.title || m.name || `الوجبة ${mealNum}`;
      return {
        ...m,
        ...(fastingTimes && !m.time ? { time: fastingTimes[mIdx] } : {}),
        id: m.id || `m${mealNum}`,
        title: cleanMealTitle(rawTitle, mealNum),
        completed: !!m.completed,
        items: (m.items || []).map((it, itIdx) => ({
          ...it,
          id: it.id || `i_${mIdx + 1}_${itIdx + 1}`,
          code: it.code || it.food_code,
          name: cleanItemName(it.name || it.name_ar || 'صنف غذائي'),
          amount: Number(it.amount || it.portion_g || 100),
          unit: it.unit || 'جم'
        }))
      };
    });
  }

  return [];
}

export function adaptSessionToInteractiveWorkout(session, index = 0, weekContext = null) {
  if (!session) return null;
  const title = session.session_name || session.name || session.title || `اليوم التدريبي ${index + 1}`;
  const warmupProtocol = session.warmup_protocol || session.warmupProtocol || 'إحماء عام 5 دقائق + حركات الإطالة والتفعيل الديناميكي';
  
  const rawExercises = session.exercises || [];
  const exercises = rawExercises.map((ex, exIdx) => {
    const names = getExerciseDisplayNames(ex);
    const exId = String(ex.id || ex.exercise_code || ex.code || `ex_${index}_${exIdx}`);
    const presc = ex.prescription || {};
    const storedSets = presc.sets || (Array.isArray(ex.sets) ? ex.sets.length : Number(ex.sets || ex.target_sets || ex.prescribed_sets)) || null;
    const storedReps = (presc.target_min && presc.target_max)
      ? `${presc.target_min}-${presc.target_max}`
      : (ex.reps || ex.target_reps || (Array.isArray(ex.sets) && ex.sets[0]?.reps) || '');
    // No sets or no reps: the dose is not set yet, and the client is shown no numbers at all.
    const doseMissing = !storedSets || !storedReps;
    const numSets = doseMissing ? null : storedSets;
    const targetReps = doseMissing ? '' : storedReps;
    const restSec = doseMissing ? null : Number(presc.rest_seconds || ex.rest_seconds || ex.restDurationSec || ex.rest_sec) || 75;
    const targetRir = doseMissing ? null : (presc.target_rir ?? ex.rir ?? weekContext?.target_rir ?? 2);
    // The coach's own note wins; engine-written clinical reasons never reach the client.
    const coachNote = resolveExerciseNote(ex);
    const safety = coachNote || resolveExerciseNote({ cues_ar: ex.cue }) || 'الحفاظ على المدى الحركي الكامل والتحكم في الوزن بالنزول';
    const targetWeight = ex.working_weight_kg || ex.weight || '0';

    let sets = [];
    if (Array.isArray(ex.sets) && ex.sets.length > 0 && typeof ex.sets[0] === 'object') {
      sets = ex.sets.map((s, sIdx) => ({
        setNum: s.setNum || s.set_number || sIdx + 1,
        weight: String(s.weight || targetWeight),
        reps: String(s.reps || targetReps),
        prevBest: s.prevBest || `${s.weight || targetWeight}kg × ${s.reps || targetReps}`,
        completed: Boolean(s.completed)
      }));
    } else {
      for (let i = 1; i <= numSets; i++) {
        sets.push({
          setNum: i,
          weight: String(targetWeight),
          reps: String(targetReps),
          prevBest: `${targetWeight}kg × ${targetReps}`,
          completed: false
        });
      }
    }

    const videoUrl = ex.video_url || (ex.video_id ? `https://www.youtube.com/watch?v=${ex.video_id}` : '');
    const cues = coachNote || resolveExerciseNote({ cues_ar: ex.cues }) || safety;
    const mistakes = ex.mistakes_ar || ex.mistakes || '';
    const imgStretch = ex.image_stretch || (ex.images && ex.images[0]) || `/exercises/${exId}/0.jpg`;
    const imgContraction = ex.image_contraction || (ex.images && ex.images[1]) || `/exercises/${exId}/1.jpg`;

    return {
      id: exId,
      code: ex.code || ex.exercise_code || exId,
      name: names.nameEn,
      nameEn: names.nameEn,
      nameAr: names.nameAr,
      muscle_group: ex.muscle_group || ex.target_muscle || '',
      muscle_ar: ex.muscle_ar || '',
      equipment: ex.equipment || '',
      equipment_ar: ex.equipment_ar || '',
      // B28 (P11 / C16): the old check read `ex.muscle`, a field the served
      // exercises do not carry — and the engine never ships `isCompound` —
      // so every exercise fell through to "تمرين عزل", even squats and
      // bench presses. The shared classifier reads the exercise code
      // (compound lists + pattern fallback) and spells it correctly.
      isCompound: Boolean(ex.isCompound ?? isCompoundExercise(ex)),
      doseMissing,
      restDurationSec: restSec,
      targetRir: targetRir,
      prescription: presc,
      safetyNote: safety,
      coachNote,
      cues_ar: cues,
      mistakes_ar: mistakes,
      video_url: videoUrl,
      video_id: ex.video_id || '',
      image_stretch: imgStretch,
      image_contraction: imgContraction,
      targetSets: numSets,
      targetReps: targetReps,
      targetWeight: targetWeight,
      completed: Boolean(ex.completed || (sets.length > 0 && sets.every(s => s.completed))),
      sets
    };
  });

  return {
    title,
    sessionCode: session.session_code || session.code || '',
    duration: session.duration || '55 دقيقة',
    warmupProtocol,
    // B28-F1 (C11): a training session is never a rest day. The hook merges
    // this object over the previous session, so the flag must be spelled out
    // here — otherwise a rest-day flag from the previously viewed day
    // survives the merge and the training card shows the rest header.
    is_rest_day: false,
    exercises: exercises.length > 0 ? exercises : undefined
  };
}
