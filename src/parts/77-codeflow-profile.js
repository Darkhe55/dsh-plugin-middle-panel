// Per-language profile for line classification. One table instead of scattered regexes: adding a
// language is a data change, and scaffolding, declarations, I/O, jumps and entry markers all come
// from the same place. Comment syntax stays in FLOW_SYNTAX; this table covers semantics.
// A null entry means the language has no such construct.

const FLOW_PROFILE_BRACE = {
  scaffold: /^[{}()[\];,]+$/,
  branch: /^(?:if|else\s+if|elseif|elif|else|switch|case|default)\b/,
  loop: /^(?:for|foreach|while|do)\b/,
  guard: /^(?:try|catch|finally)\b/,
  exit: /^(?:return|throw|raise|panic|exit)\b/,
  jumpBreak: /^break\b/,
  jumpContinue: /^continue\b/,
  declare: /^(?:import|from|require|include|#include|#import)\b/,
  io: /\b(?:print|println|printf|console\.\w+|cout|cin|scanf|input|prompt|readline)\b/,
  entry: /^(?:function\s+main|int\s+main|void\s+main|func\s+main|fn\s+main|def\s+main|main\s*\()/,
  subroutine: /^(?:function|def|fn|func|fun|class|interface|struct|impl|trait|enum|record|object)\b/,
};

// Declaration keywords differ enough to be per language: `use` is Rust, `package` is Go and
// Java, `using` is C# / C++, `namespace` is PHP. Keeping them out of the shared profile stops a
// plain call such as `use(item)` from being read as a declaration.
const FLOW_LANG_PROFILE = {
  js: FLOW_PROFILE_BRACE,
  ts: FLOW_PROFILE_BRACE,
  c: Object.assign({}, FLOW_PROFILE_BRACE, {
    declare: /^(?:import|from|require|include|#include|#import|using)\b/,
    io: /\b(?:printf|puts|fprintf|cout|cin|scanf|gets|perror)\b/,
    entry: /^(?:int|void)\s+main\s*\(/,
  }),
  java: Object.assign({}, FLOW_PROFILE_BRACE, {
    declare: /^(?:import|from|require|include|#include|#import|package)\b/,
    io: /\b(?:System\.(?:out|err)\.print\w*|print|println|printf|Scanner|BufferedReader)\b/,
    entry: /^(?:public\s+static\s+void|static\s+void|public\s+void)\s+main\s*\(/,
  }),
  php: Object.assign({}, FLOW_PROFILE_BRACE, {
    declare: /^(?:import|from|require|include|#include|#import|use|namespace)\b/,
    io: /\b(?:echo|print|printf|var_dump|fwrite|file_get_contents)\b/,
  }),
  go: Object.assign({}, FLOW_PROFILE_BRACE, {
    declare: /^(?:import|from|require|include|#include|#import|package)\b/,
    branch: /^(?:if|else|switch|case|default|select)\b/,
    loop: /^for\b/,
    guard: /^(?:defer|go)\b/,
    fallthrough: /^fallthrough\b/,
    io: /\b(?:fmt\.(?:Print|Println|Printf|Fprint\w*)|println|print|log\.\w+)\b/,
    entry: /^func\s+main\s*\(/,
  }),
  rs: Object.assign({}, FLOW_PROFILE_BRACE, {
    declare: /^(?:import|from|require|include|#include|#import|use|mod|extern)\b/,
    branch: /^(?:if|else\s+if|else|match)\b/,
    loop: /^(?:for|while|loop)\b/,
    guard: null,
    earlyReturn: /\?\s*[;,]?\s*$/,
    exit: /^(?:return|panic!|unreachable!|std::process::exit)\b/,
    io: /\b(?:println!|print!|eprintln!|eprint!|write!|writeln!|read_line)\b/,
    entry: /^fn\s+main\s*\(/,
  }),
  py: {
    scaffold: null,
    branch: /^(?:if|elif|else|match|case)\b/,
    loop: /^(?:for|while)\b/,
    guard: /^(?:try|except|finally|with)\b/,
    exit: /^(?:return|raise|exit|sys\.exit)\b/,
    jumpBreak: /^break\b/,
    jumpContinue: /^continue\b/,
    declare: /^(?:import|from)\b/,
    io: /\b(?:print|input|open|read|write|readlines?)\b/,
    entry: /^if\s+__name__\b/,
    subroutine: /^(?:def|class|async\s+def)\b/,
  },
  rb: {
    scaffold: /^end\b/,
    branch: /^(?:if|elsif|else|unless|case|when)\b/,
    loop: /^(?:while|until|for|each|loop)\b/,
    guard: /^(?:begin|rescue|ensure)\b/,
    exit: /^(?:return|raise|exit|abort)\b/,
    jumpBreak: /^break\b/,
    jumpContinue: /^(?:next|redo|retry)\b/,
    declare: /^(?:require|require_relative|include|load|autoload)\b/,
    io: /\b(?:puts|print|p|gets|read|write)\b/,
    entry: /^def\s+(?:self\.)?main\b/,
    subroutine: /^(?:def|class|module)\b/,
  },
  lua: {
    scaffold: /^end\b/,
    branch: /^(?:if|elseif|else)\b/,
    loop: /^(?:for|while|repeat|until)\b/,
    guard: null,
    exit: /^(?:return|error|os\.exit)\b/,
    jumpBreak: /^break\b/,
    jumpContinue: null,
    declare: /^(?:require|local\s+[\w.,\s]+\s*=\s*require)\b/,
    io: /\b(?:print|io\.(?:write|read|open))\b/,
    entry: /^(?:local\s+)?function\s+main\b/,
    subroutine: /^(?:function|local\s+function)\b/,
  },
  sh: {
    scaffold: /^(?:(?:fi|done|esac|then|do)\b|[;&]+$)/,
    branch: /^(?:if|elif|else|case)\b/,
    loop: /^(?:for|while|until)\b/,
    guard: /^trap\b/,
    shortCircuit: /&&|\|\|/,
    exit: /^(?:exit|return)\b/,
    jumpBreak: /^break\b/,
    jumpContinue: /^continue\b/,
    declare: /^(?:source|\.)\s+\S/,
    io: /\b(?:echo|printf|read)\b/,
    entry: /^main\s*\(\)/,
    subroutine: /^(?:function\s+\w+|[\w.]+\s*\(\)\s*\{)/,
  },
};

function flowLangProfile(lang) {
  return FLOW_LANG_PROFILE[lang] || FLOW_PROFILE_BRACE;
}

// Which clause may follow which one in a branch chain: if -> elif/else, try -> catch/except/
// rescue/finally/ensure (and Python's else), and a handler -> finally/ensure/else.
function flowChainFollows(current, candidate) {
  const kind = current.kind;
  const next = candidate.kind;
  if (kind === 'if' || kind === 'elif') return next === 'elif' || next === 'else';
  if (kind === 'try') return next === 'catch' || next === 'except' || next === 'rescue' || next === 'finally' || next === 'ensure' || next === 'else';
  if (kind === 'catch' || kind === 'except' || kind === 'rescue') return next === 'finally' || next === 'ensure' || next === 'else';
  return false;
}

// Clause headers that continue a chain instead of starting one.
const FLOW_CHAIN_TAIL_KINDS = new Set(['else', 'catch', 'except', 'rescue', 'finally', 'ensure']);
