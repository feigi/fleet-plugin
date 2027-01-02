// How a `gh` reply's shape is checked, and how a refusal of it quotes what gh
// actually sent.

// Shared by the shape checks in ci-state.mjs and status-contexts.mjs. The
// fields read off a row (r.headSha, j.name, ...) are bare property reads, safe
// on any object even one missing that field — undefined flows into a comparison
// or a String(), never a throw. Only a `null` throws on that first read — an
// array, string, number or boolean reads back `undefined` like any other
// missing field (measured). Refusing all of them is still right: none is a row,
// and the silent ones are the same failure one notch quieter, a wrong-shape
// reply read as a field-less one. Object-ness is the refusal, not each field's
// type — checking e.g. that a job's `conclusion` were a string would wrongly
// refuse a legitimate in-progress job, whose conclusion is `null`.
export const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// One truncation rule for every raw gh value quoted into a refusal: cut at n
// chars behind a visible marker, shared by a non-JSON die and by `saw` below.
// An unmarked cut reads as the whole value — the length quoted is gh's, not the
// caller's — so a bare `raw.trim().slice(0, n)` would be exactly the lie
// `saw`'s own comment (below) declares unacceptable.
export const cut = (s, n = 120) => (s.length > n ? `${s.slice(0, n)}… (truncated)` : s);

// What a shape refusal is FOR is telling a reader what gh actually sent, and
// "missing <field>" told them the opposite of it. ci-state.mjs's field guards
// once printed one identical "missing" line (measured) whether the key was
// absent, its value an empty string or its value not a string, so a reader
// went hunting for a key gh had in fact returned as `""`, `42` or `null`.
// `saw` reports the value instead, and claims absence only when the key really
// is absent.
//
// `Object.hasOwn`, not `key in obj`: `in` answers for the prototype chain
// too, and throws outright on a non-object (measured: TypeError, "Cannot use
// 'in' operator"). Every call site refuses a non-object ahead of any field
// check, so `in` would work there today — but a field guard reordered past
// that refusal would turn this diagnostic into the very exit-1-as-verdict
// crash the shape checks exist to prevent, where `hasOwn` just answers
// `false`.
//
// JSON.stringify, not the raw value: it is what makes `""` visible at all and
// what tells the string `"42"` from the number 42. It always returns a string
// here — the value came from JSON.parse, and no JSON value stringifies to
// `undefined`. Cut through the shared `cut()` above — the same visible-
// marker rule the non-JSON die uses, because the length quoted here is
// gh's, not the caller's, same as there.
export const saw = (obj, key) => {
  if (!Object.hasOwn(obj, key)) return "the key is absent";
  const shown = JSON.stringify(obj[key]);
  return `got ${cut(shown)}`;
};
