import { normalizeTestMacroPreset } from "./test-macro-preset.mjs";
import { runTestMacro } from "./test-macro-runtime.mjs";
import { openTestMacroBuilder } from "./test-macro-builder.mjs";

export const testMacros = Object.freeze({
  open: openTestMacroBuilder,
  run: runTestMacro,
  normalize: normalizeTestMacroPreset,
});

export { openTestMacroBuilder };
