// How a refusal of a `gh` reply's shape quotes what gh actually sent.

// One truncation rule for every raw gh value quoted into a refusal: cut at n
// chars behind a visible marker, shared by a non-JSON die and by `saw` below.
// An unmarked cut reads as the whole value — the length quoted is gh's, not the
// caller's — so a bare `raw.trim().slice(0, n)` would be exactly the lie
// `saw`'s own comment (below) declares unacceptable.
export const cut = (s, n = 120) => (s.length > n ? `${s.slice(0, n)}… (truncated)` : s);

// What a shape refusal is FOR is telling a reader what gh actually sent, and
// "missing <field>" told them the opposite of it. Two `gh pr view` field
// guards cover three faults at once — the key absent, the value an
// empty string, the value not a string — and a `jobs` guard two of the same
// kind, and every one of them printed a single identical "missing" line
// (measured), so a reader went hunting for a key gh had in fact
// returned as `""`, `42` or `null`. `saw` reports the value instead, and
// claims absence only when the key really is absent.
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
