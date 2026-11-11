// @vitest-environment jsdom
// B26 (C39): the coach editor for a client with no intake and no plan
// (1001 in the live re-test) never loads — it sits on invented data: a
// person "أحمد محمود العوضي", an ELITE package, targets 2000/150/200/60,
// 0 planned calories, and its analytics panel says weight 75 with no
// known source. The same invented data flashes briefly in 1002's editor
// before the real data arrives.
//
// The editor must show real client data, or an honest empty state
// ("لسه مفيش استمارة ولا خطة"), and never show invented data as real.
// While a client's data is loading, only a loading state may show.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from '../frontend/node_modules/react/index.js';
import { createRoot } from '../frontend/node_modules/react-dom/client.js';
import { MemoryRouter } from '../frontend/node_modules/react-router-dom/dist/index.js';
import CoachEditor from '../frontend/src/pages/CoachEditor.jsx';
import { EMPTY_PROGRAM } from '../frontend/src/pages/CoachEditor/constants/coachEditorConstants.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const hookBox = vi.hoisted(() => ({ current: null }));
vi.mock('../frontend/src/pages/CoachEditor/hooks/index.js', () => ({
  useCoachEditorData: () => hookBox.current,
}));

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const readSrc = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

function mockEditor(overrides = {}) {
  return {
    clientCodeParam: '1001',
    trainingCycle: null,
    saving: false,
    publishing: false,
    program: EMPTY_PROGRAM,
    setProgram: vi.fn(),
    activeSessionDemand: null,
    weeklyVolumeAudit: null,
    coachNotes: '',
    setCoachNotes: vi.fn(),
    activeSessionIdx: 0,
    setActiveSessionIdx: vi.fn(),
    activeWorkspaceTab: 'TRAINING',
    setActiveWorkspaceTab: vi.fn(),
    notification: null,
    selectedWeek: 1,
    setSelectedWeek: vi.fn(),
    activeVideoModalEx: null,
    setActiveVideoModalEx: vi.fn(),
    clientsList: [],
    queueFilter: 'ALL',
    setQueueFilter: vi.fn(),
    queueTierFilter: 'ALL',
    setQueueTierFilter: vi.fn(),
    queueSearch: '',
    setQueueSearch: vi.fn(),
    allExercisesList: [],
    cardioSwapModal: false,
    setCardioSwapModal: vi.fn(),
    isLabModalOpen: false,
    setIsLabModalOpen: vi.fn(),
    addFoodModal: { open: false, mealId: null },
    setAddFoodModal: vi.fn(),
    swapFoodModal: { open: false, mealId: null, itemIdx: null, currentItem: null },
    setSwapFoodModal: vi.fn(),
    addExModal: { open: false, sessionIdx: null },
    setAddExModal: vi.fn(),
    swapExModal: { open: false, sessionIdx: null, exIdx: null, currentEx: null },
    setSwapExModal: vi.fn(),
    mobilityModal: { open: false, type: 'WARMUP', sessionIdx: null },
    setMobilityModal: vi.fn(),
    allMobilityList: [],
    exModalSearch: '',
    setExModalSearch: vi.fn(),
    addExMuscleFilter: 'ALL',
    setAddExMuscleFilter: vi.fn(),
    addExEquipmentFilter: 'ALL',
    setAddExEquipmentFilter: vi.fn(),
    foodModalSearch: '',
    setFoodModalSearch: vi.fn(),
    mobilityModalSearch: '',
    setMobilityModalSearch: vi.fn(),
    swapFoodSearch: '',
    setSwapFoodSearch: vi.fn(),
    swapExSearch: '',
    setSwapExSearch: vi.fn(),
    handleSelectClient: vi.fn(),
    showToast: vi.fn(),
    handleAddFoodToMeal: vi.fn(),
    handleExecuteFoodSwap: vi.fn(),
    handleExecuteExerciseSwap: vi.fn(),
    handleUpdateExerciseParam: vi.fn(),
    handleMoveExercise: vi.fn(),
    handleDuplicateSession: vi.fn(),
    handleDeleteSession: vi.fn(),
    handleDeleteExercise: vi.fn(),
    handleAddExerciseToSession: vi.fn(),
    handleSelectCardioModality: vi.fn(),
    handleUpdateCardioParam: vi.fn(),
    handleAddMobilityToSession: vi.fn(),
    handleRemoveMobilityFromSession: vi.fn(),
    handleSaveDraft: vi.fn(),
    handleApproveAndPublish: vi.fn(),
    filteredQueue: [],
    displayedQueue: [],
    urgentCount: 0,
    pendingPlanCount: 0,
    needsUpdateCount: 0,
    currentWeekData: null,
    currentSessions: [],
    activeSession: null,
    pendingIntake: null,
    generatingDraft: false,
    handleGenerateDraftFromIntake: vi.fn(),
    clientProgression: null,
    clientFasting: null,
    fastingSaving: false,
    updateFastingOverride: vi.fn(),
    medicalReviewPrompt: null,
    setMedicalReviewPrompt: vi.fn(),
    confirmMedicalReviewAndPublish: vi.fn(),
    handleDuplicateExercise: vi.fn(),
    handleCopyExerciseToSession: vi.fn(),
    handleApplyDayTemplate: vi.fn(),
    PRESET_TRAINING_DAY_TEMPLATES: [],
    handleUpdateSupplementsInCardio: vi.fn(),
    loading: false,
    hasProgram: false,
    ...overrides,
  };
}

// Client 1001 as the acceptance record describes him: a real client with
// a real name and a real MAX package, but no intake and no plan.
function client1001Program() {
  return {
    ...EMPTY_PROGRAM,
    client: {
      ...EMPTY_PROGRAM.client,
      client_code: '1001',
      full_name: 'حوده زيكو',
      package_name: 'باقة MAX',
    },
  };
}

// Client 1002's real plan as the re-test saw it: 2533/180/314/62.
function client1002Program() {
  return {
    ...EMPTY_PROGRAM,
    client: {
      ...EMPTY_PROGRAM.client,
      id: 2,
      client_code: '1002',
      full_name: 'عميل تجريبي',
      age: 28,
      height_cm: 178,
      weight_kg: 92,
      package_name: 'باقة MAX',
    },
    nutrition: {
      ...EMPTY_PROGRAM.nutrition,
      targets: { calories: 2533, protein: 180, carbs: 314, fats: 62 },
    },
  };
}

let container = null;
let root = null;

async function renderEditor() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(CoachEditor)
      )
    );
  });
  await act(async () => {});
  return container.textContent || '';
}

beforeEach(() => {
  hookBox.current = mockEditor();
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = null;
  if (container) container.remove();
  container = null;
  document.body.innerHTML = '';
});

describe('C39: editor for a client with no intake and no plan (1001)', () => {
  it('shows the real name and package, never the invented person or ELITE', async () => {
    hookBox.current = mockEditor({
      program: client1001Program(),
      clientsList: [
        {
          client_code: '1001',
          full_name: 'حوده زيكو',
          subscription_package: 'MAX',
          queue_status: 'PENDING_PLAN',
        },
      ],
      displayedQueue: [
        {
          client_code: '1001',
          full_name: 'حوده زيكو',
          subscription_package: 'MAX',
          queue_status: 'PENDING_PLAN',
        },
      ],
      filteredQueue: [
        {
          client_code: '1001',
          full_name: 'حوده زيكو',
          subscription_package: 'MAX',
          queue_status: 'PENDING_PLAN',
        },
      ],
    });
    const text = await renderEditor();
    expect(text).toContain('حوده زيكو');
    // The queue's tier FILTER is labelled ELITE too — that is UI chrome,
    // not a claim about this client. Scope the package claim to the
    // header row (code + name + package badge).
    const headerRow = container.querySelector('h4').parentElement;
    expect(headerRow.textContent).toContain('باقة MAX');
    expect(headerRow.textContent).not.toContain('باقة ELITE');
    expect(text).not.toContain('أحمد محمود العوضي');
    expect(text).not.toContain('1900 kcal');
    expect(text).not.toContain('8500 خطوة');
  });

  it('names an unknown client by his real code, with no invented name or package', async () => {
    hookBox.current = mockEditor({
      program: {
        ...EMPTY_PROGRAM,
        client: { ...EMPTY_PROGRAM.client, client_code: '1001' },
      },
    });
    const text = await renderEditor();
    expect(text).toContain('متدرب #1001');
    const headerRow = container.querySelector('h4').parentElement;
    expect(headerRow.textContent).not.toContain('باقة');
    expect(text).not.toContain('أحمد محمود العوضي');
  });

  it('says honestly that there is no intake and no plan yet', async () => {
    hookBox.current = mockEditor({ program: client1001Program() });
    const text = await renderEditor();
    expect(text).toContain('لسه مفيش استمارة ولا خطة');
  });

  it('nutrition tab shows no invented targets (2000/150/200/60)', async () => {
    hookBox.current = mockEditor({
      program: client1001Program(),
      activeWorkspaceTab: 'NUTRITION',
    });
    const text = await renderEditor();
    expect(text).not.toContain('2000 kcal');
    expect(text).not.toContain('1900 kcal');
    expect(text).not.toContain('0g / 150g');
    expect(text).not.toContain('0g / 200g');
    expect(text).not.toContain('0g / 60g');
    expect(text).toContain('لسه مفيش استمارة ولا خطة');
  });

  it('analytics panel shows no invented weight 75', async () => {
    hookBox.current = mockEditor({
      program: client1001Program(),
      isLabModalOpen: true,
    });
    const text = await renderEditor();
    expect(text).not.toContain('الوزن: 75 كجم');
    expect(text).toContain('الوزن: —');
  });

  it('cardio tab shows no invented sessions / minutes / steps / water', async () => {
    hookBox.current = mockEditor({
      program: client1001Program(),
      activeWorkspaceTab: 'CARDIO_HABITS',
    });
    const text = await renderEditor();
    expect(text).not.toContain('3 جلسات');
    expect(text).not.toContain('30 دقيقة');
    const numberInputs = [...container.querySelectorAll('input[type="number"]')];
    const values = numberInputs.map((input) => input.value);
    expect(values).not.toContain('8500');
    expect(values).not.toContain('3.8');
    expect(text).toContain('لسه مفيش استمارة ولا خطة');
  });
});

describe('C39: no invented-data flash while 1002 loads', () => {
  it('shows only a loading state, then 1002 real data — never the fake set', async () => {
    hookBox.current = mockEditor({
      clientCodeParam: '1002',
      loading: true,
      hasProgram: false,
      program: {
        ...EMPTY_PROGRAM,
        client: { ...EMPTY_PROGRAM.client, client_code: '1002' },
      },
    });
    const loadingText = await renderEditor();
    expect(loadingText).toContain('جارٍ تحميل بيانات العميل');
    expect(loadingText).not.toContain('أحمد محمود العوضي');
    expect(loadingText).not.toContain('باقة ELITE');
    expect(loadingText).not.toContain('1900 kcal');

    hookBox.current = mockEditor({
      clientCodeParam: '1002',
      loading: false,
      hasProgram: true,
      program: client1002Program(),
    });
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(CoachEditor)
        )
      );
    });
    await act(async () => {});
    const text = container.textContent || '';
    expect(text).toContain('عميل تجريبي');
    expect(text).toContain('2533');
    expect(text).not.toContain('أحمد محمود العوضي');
    expect(text).not.toContain('لسه مفيش استمارة ولا خطة');
  });
});

describe('C39: no invented defaults in the render paths (source)', () => {
  it('header never falls back to the invented person', () => {
    const header = readSrc('frontend/src/pages/CoachEditor/components/CoachHeaderBar.jsx');
    expect(header).not.toContain('أحمد محمود العوضي');
  });

  it('nutrition tab never falls back to invented targets', () => {
    const tab = readSrc('frontend/src/features/coach/components/CoachEditorNutritionTab.jsx');
    expect(tab).not.toContain('|| 2000');
    expect(tab).not.toContain('|| 150');
    expect(tab).not.toContain('|| 200');
    expect(tab).not.toContain('|| 60');
  });

  it('editor tab chips never fall back to invented counts', () => {
    const editor = readSrc('frontend/src/pages/CoachEditor.jsx');
    expect(editor).not.toContain('|| 1900');
    expect(editor).not.toContain('|| 8500');
    expect(editor).not.toContain('|| 3} أيام');
  });

  it('cardio tab never falls back to invented counts', () => {
    const tab = readSrc('frontend/src/pages/CoachEditor/components/CoachCardioHabitsTab.jsx');
    expect(tab).not.toContain('|| 8500');
    expect(tab).not.toContain('|| 3.8');
    expect(tab).not.toContain('|| 3} جلسات');
    expect(tab).not.toContain('|| 30} دقيقة');
  });

  it('analytics weight is never invented as 75', () => {
    const studio = readSrc('frontend/src/components/clinical/LabBiomarkersReviewStudio.jsx');
    expect(studio).not.toContain('weight_kg || 75');
    const engine = readSrc('frontend/src/utils/clinicalBiomarkerEngine.js');
    expect(engine).not.toContain('|| 75');
  });

  it('mapped program targets are never invented as 2000/150/200/50', () => {
    const hook = readSrc('frontend/src/pages/CoachEditor/hooks/useCoachEditorData.js');
    expect(hook).not.toContain('rawNutrition?.targets?.calories || 2000');
    expect(hook).not.toContain('rawNutrition?.targets?.protein || 150');
    expect(hook).not.toContain('rawNutrition?.targets?.carbs || 200');
    expect(hook).not.toContain('rawNutrition?.targets?.fats || 50');
    // The editor starts loading: the first paint is a loading state,
    // never the empty program with invented fallbacks.
    expect(hook).toContain('const [loading, setLoading] = useState(true)');
  });
});
