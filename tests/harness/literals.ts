// A small scanner for the string and template literals of a TypeScript source, with the calls that enclose each: it finds
// player-facing words written in code instead of in a registered table.

export interface Literal {
  /** 1-based line the literal starts on. */
  line: number;
  /** The text, with each `${…}` of a template written as `{}`. */
  text: string;
  template: boolean;
  /** Callee names of the calls enclosing the literal, innermost last (`h`, `new Error`, `console.warn`). */
  calls: readonly string[];
}

const REGEX_PRECEDERS = new Set(["(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);
const isIdent = (c: string | undefined) => c !== undefined && /[A-Za-z0-9_$]/.test(c);
/** A call written with type arguments, read back from its `(`: `name<T>`, nested one deep (`name<Map<K, V>>`). */
const TYPED_CALL = /([A-Za-z_$][\w$.]*)\s*<[^<>;(){}=]*(?:<[^<>;(){}=]*>[^<>;(){}=]*)*>\s*$/;

/** Every string and template literal in `source`, outside comments and regular expressions. */
export function scanLiterals(source: string): Literal[] {
  const out: Literal[] = [];
  const n = source.length;
  let i = 0, line = 1;
  // The call stack: one entry per open `(`, `[` or `{` (callee name for a call's paren, else "").
  const stack: string[] = [];
  let last = "", lastWord = "";
  const calls = () => stack.filter(Boolean);
  /**
   * The callee of the `(` at `i` ("": none). A call's type arguments stand between its name and its paren: read as no
   * call at all, a table written `registerWords<T>(…)` had every word in it counted as copy outside a table.
   */
  const callee = (): string => {
    let name = lastWord, start = i - lastWord.length;
    if (last === ">") {
      const from = Math.max(0, i - 200), typed = TYPED_CALL.exec(source.slice(from, i));
      if (!typed) return "";
      name = typed[1]!;
      start = from + typed.index;
    } else if (last !== "a") return "";
    return (/\bnew\s*$/.test(source.slice(Math.max(0, start - 5), start)) ? "new " : "") + name;
  };

  const readString = (quote: string) => {
    const startLine = line;
    let text = "";
    i++;
    while (i < n && source[i] !== quote) {
      if (source[i] === "\\") { text += source[i + 1] === "n" ? "\n" : source[i + 1]; i += 2; continue; }
      if (source[i] === "\n") line++;
      text += source[i++];
    }
    i++;
    out.push({ line: startLine, text, template: false, calls: calls() });
  };

  // A template's static text; each `${…}` is scanned as code and leaves `{}`.
  const readTemplate = () => {
    const startLine = line;
    let text = "";
    const at = out.length;
    i++;
    while (i < n && source[i] !== "`") {
      if (source[i] === "\\") { text += source[i + 1]; i += 2; continue; }
      if (source[i] === "$" && source[i + 1] === "{") {
        i += 2;
        text += "{}";
        scanCode(true);
        continue;
      }
      if (source[i] === "\n") line++;
      text += source[i++];
    }
    i++;
    // The template itself comes before the literals nested in its expressions.
    out.splice(at, 0, { line: startLine, text, template: true, calls: calls() });
  };

  const scanCode = (inTemplate: boolean) => {
    let depth = 0;
    while (i < n) {
      const c = source[i]!;
      if (c === "\n") { line++; i++; continue; }
      if (c === " " || c === "\t" || c === "\r") { i++; continue; }
      if (c === "/" && source[i + 1] === "/") { while (i < n && source[i] !== "\n") i++; continue; }
      if (c === "/" && source[i + 1] === "*") { i += 2; while (i < n && !(source[i] === "*" && source[i + 1] === "/")) { if (source[i] === "\n") line++; i++; } i += 2; continue; }
      if (c === '"' || c === "'") { readString(c); last = '"'; lastWord = ""; continue; }
      if (c === "`") { readTemplate(); last = '"'; lastWord = ""; continue; }
      if (c === "/" && (last === "" || REGEX_PRECEDERS.has(last) || lastWord === "return")) {
        i++;
        let inClass = false;
        while (i < n && (source[i] !== "/" || inClass)) {
          if (source[i] === "\\") i++;
          else if (source[i] === "[") inClass = true;
          else if (source[i] === "]") inClass = false;
          i++;
        }
        i++;
        while (isIdent(source[i])) i++;
        last = '"'; lastWord = "";
        continue;
      }
      if (isIdent(c)) {
        let j = i;
        while (j < n && (isIdent(source[j]) || (source[j] === "." && isIdent(source[j + 1])))) j++;
        lastWord = source.slice(i, j);
        i = j;
        last = "a";
        continue;
      }
      if (c === "(") { stack.push(callee()); depth++; i++; last = c; lastWord = ""; continue; }
      if (c === "[" || c === "{") { stack.push(""); depth++; i++; last = c; lastWord = ""; continue; }
      if (c === ")" || c === "]" || c === "}") {
        if (c === "}" && inTemplate && depth === 0) { i++; return; }
        stack.pop(); depth--; i++; last = c; lastWord = ""; continue;
      }
      last = c; lastWord = "";
      i++;
    }
  };
  scanCode(false);
  return out;
}
