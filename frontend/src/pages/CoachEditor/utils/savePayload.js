import { mirrorEditedStepsIntoProgram } from '../../../utils/planStepsTarget.js';
import { withoutEditorMarks } from './exerciseDose.js';

/** The program_data an editor save sends: the whole editor program (master objects included) and the note. */
export function programDataForSave(program, coachNotes) {
  return { ...withoutEditorMarks(mirrorEditedStepsIntoProgram(program)), coach_notes: coachNotes };
}
