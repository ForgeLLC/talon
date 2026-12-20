import { ui } from "./locale";
import alibaba from "../assets/providers/alibaba.svg";
import alibabacloud from "../assets/providers/alibabacloud.svg";
import anthropic from "../assets/providers/anthropic.svg";
import assemblyai from "../assets/providers/assemblyai.svg";
import deepgram from "../assets/providers/deepgram.svg";
import elevenlabs from "../assets/providers/elevenlabs.svg";
import gemini from "../assets/providers/gemini.svg";
import google from "../assets/providers/google.svg";
import groq from "../assets/providers/groq.svg";
import lmstudio from "../assets/providers/lmstudio.svg";
import microsoft from "../assets/providers/microsoft.svg";
import mistral from "../assets/providers/mistral.svg";
import nvidia from "../assets/providers/nvidia.svg";
import ollama from "../assets/providers/ollama.svg";
import openai from "../assets/providers/openai.svg";
import qwen from "../assets/providers/qwen.svg";
import salesforce from "../assets/providers/salesforce.svg";
import telnyx from "../assets/providers/telnyx.ico";
import together from "../assets/providers/together.svg";
const icons = new Map<string, string>([
  ["alibaba", alibaba],
  ["alibabacloud", alibabacloud],
  ["anthropic", anthropic],
  ["assemblyai", assemblyai],
  ["deepgram", deepgram],
  ["elevenlabs", elevenlabs],
  ["gemini", gemini],
  ["google", google],
  ["groq", groq],
  ["lmstudio", lmstudio],
  ["microsoft", microsoft],
  ["mistral", mistral],
  ["nvidia", nvidia],
  ["ollama", ollama],
  ["openai", openai],
  ["qwen", qwen],
  ["salesforce", salesforce],
  ["telnyx", telnyx],
  ["together", together],
]);
import { AudioLines, Cable } from "lucide-react";
import "./providerMarks.css";
export function ProviderMark({ brand }: { brand: string }) {
  const src = icons.get(brand);
  if (!src)
    return brand === "whisper" ? (
      <AudioLines aria-hidden="true" />
    ) : (
      <Cable aria-hidden="true" />
    );
  return (
    <img
      className="providerMark"
      data-brand={brand}
      src={src}
      width="21"
      height="21"
      alt={ui("")}
      draggable={false}
    />
  );
}
