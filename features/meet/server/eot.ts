/**
 * The end-of-turn model (19 Dec): the chance that what someone has said so far ends their turn, from
 * the words and up to four turns before. anyreach-ai/semantic-turn-taking at e3a3738 (Apache-2.0,
 * Qwen2.5-0.5B, int8 ONNX), chosen in research_notes/"Jarvis turn taking": on LiveKit's open
 * eot-bench it cut the mean wait at today's false-cutoff rate from 908 to 638 ms. Runs inside the
 * bot on the Studio; its two packages (onnxruntime-node, @huggingface/transformers) are installed
 * only there, so they are imported by name at run time.
 */
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** Earlier turns, oldest first: "a" for Jarvis, "u" for anyone else. */
export type Turns = ["a" | "u", string][];

type Tensor = { data: ArrayLike<number | bigint>; dims: number[] };
type Ort = {
  Tensor: new (type: string, data: unknown, dims: number[]) => Tensor;
  InferenceSession: {
    create(
      path: string,
      opts: Record<string, unknown>
    ): Promise<{
      run(feed: Record<string, Tensor>, out: string[]): Promise<Record<string, Tensor>>;
    }>;
  };
};
type Transformers = {
  env: { allowRemoteModels: boolean; localModelPath: string };
  AutoTokenizer: {
    from_pretrained(
      id: string
    ): Promise<{ encode(t: string, o: Record<string, unknown>): number[] }>;
  };
};

const ACTIONS = [
  "<|start_speaking|>",
  "<|continue_listening|>",
  "<|start_listening|>",
  "<|continue_speaking|>",
];
const LAYERS = 24;
const MAX_TOKENS = 256;

/** Loads the model from `dir` (its files at the pinned revision) and returns a scorer. */
export async function createEot(
  dir: string
): Promise<(text: string, before: Turns) => Promise<number>> {
  const ortName = "onnxruntime-node";
  const tfName = "@huggingface/transformers";
  const ortMod = (await import(ortName)) as { default?: Ort } & Ort;
  const ort = ortMod.default ?? ortMod;
  const tf = (await import(tfName)) as Transformers;
  tf.env.allowRemoteModels = false;
  tf.env.localModelPath = dirname(dir) + "/";
  const tok = await tf.AutoTokenizer.from_pretrained(basename(dir));
  const added = JSON.parse(readFileSync(join(dir, "added_tokens.json"), "utf8")) as Record<
    string,
    number
  >;
  const ids = ACTIONS.map((t) => added[t]);
  if (ids.some((x) => x === undefined)) throw new Error("end-of-turn model: action tokens missing");
  const session = await ort.InferenceSession.create(join(dir, "model_q8.onnx"), {
    intraOpNumThreads: 3,
    interOpNumThreads: 1,
    graphOptimizationLevel: "all",
  });
  const i64 = (data: BigInt64Array, dims: number[]) => new ort.Tensor("int64", data, dims);
  const empty = new ort.Tensor("float32", new Float32Array(0), [1, 2, 0, 64]);

  return async (text, before) => {
    let msgs = [
      ...before.slice(-4).map(([r, c]) => [r === "a" ? "assistant" : "user", c] as const),
      ["user", text] as const,
    ];
    let tokens: number[];
    for (;;) {
      const conv =
        msgs.map(([r, c]) => "<|im_start|>" + r + "\n" + c + "<|im_end|>\n").join("") +
        "<|predict|>";
      tokens = tok.encode(conv, { add_special_tokens: false });
      if (tokens.length <= MAX_TOKENS || msgs.length === 1) break;
      msgs = msgs.slice(1);
    }
    if (tokens.length > MAX_TOKENS) tokens = tokens.slice(-MAX_TOKENS);
    const n = tokens.length;
    const feed: Record<string, Tensor> = {
      input_ids: i64(
        BigInt64Array.from(tokens, (v) => BigInt(v)),
        [1, n]
      ),
      attention_mask: i64(
        BigInt64Array.from({ length: n }, () => BigInt(1)),
        [1, n]
      ),
      position_ids: i64(
        BigInt64Array.from({ length: n }, (_, i) => BigInt(i)),
        [1, n]
      ),
    };
    for (let i = 0; i < LAYERS; i++) {
      feed[`past_key_values.${i}.key`] = empty;
      feed[`past_key_values.${i}.value`] = empty;
    }
    const logits = (await session.run(feed, ["logits"])).logits!;
    const vocab = logits.dims[2]!;
    const at = (n - 1) * vocab;
    const raw = ids.map((id) => Number(logits.data[at + id!]));
    const top = Math.max(...raw);
    const exp = raw.map((x) => Math.exp(x - top));
    const sum = exp.reduce((a, b) => a + b, 0);
    // "start speaking" and "continue speaking": the turn is Jarvis's to take
    return (exp[0]! + exp[3]!) / sum;
  };
}
