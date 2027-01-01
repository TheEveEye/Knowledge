import assert from "node:assert/strict";
import test from "node:test";
import { axis } from "../dist/tutor-live-axis.js";

test("axis projection preserves signs and equivalent spellings without rescaling", () => {
  assert.deepEqual(axis(["−1 second", "+2 seconds", "3.5 s"], "Time (s)"), [-1, 2, 3.5]);
  assert.deepEqual(axis(["1 minute", "2 minutes", "3 min"], "Time in minutes"), [1, 2, 3]);
  assert.deepEqual(axis(["0,5 L", "2 litres", "3 liters"], "Volume [L]"), [0.5, 2, 3]);
  assert.deepEqual(axis(["1 day", "2 days"]), [1, 2]);
  assert.deepEqual(axis(["1 apple", "2 apples"]), [1, 2]);
  assert.deepEqual(axis(["1 meter per second", "2 m/s"], "Speed (m/s)"), [1, 2]);
  assert.deepEqual(axis(["−4 °C", "6 degrees Celsius"], "Temperature (°C)"), [-4, 6]);
});

test("axis projection refuses ambiguous separators, malformed data and mixed units", () => {
  for (const text of ["1,000", "−1,000 L", "1,000,000", "2/3", "2+1", "3.4.5", "9007199254740993"]) {
    assert.throws(() => axis([text]), { code: "INVALID_TUTOR_BOARD" });
  }
  for (const units of [["1 kg", "20 g"], ["1", "2 m"], ["1 mm", "2 Mm"], ["1 °C", "2 °F"],
    ["1 apple", "2 oranges"], ["1 km", "2 km/student"], ["1 m/s", "2 m/s²"]]) {
    assert.throws(() => axis(units), /consistent unit/);
  }
});

test("explicit axis units cannot contradict the plotted readings", () => {
  for (const label of ["Temperature (°F)", "Temperature (Fahrenheit)", "Temperature in degrees Fahrenheit", "Temperature °F", "°F"]) {
    assert.throws(() => axis(["5 °C", "7 °C"], label), /axis label/);
  }
  for (const label of ["Mass [g]", "kg", "Mass (mg)"]) {
    assert.throws(() => axis(["2 L", "3 L"], label), /axis label/);
  }
  assert.deepEqual(axis(["2 L", "3 L"], "Volume in tank"), [2, 3]);
});
