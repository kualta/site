import type { ReactNode } from "react";
import { parseTags, renderVariant, usage, xiaohongshuTitleLength } from "@/lib/publisher/variants";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { Textarea } from "@/components/arc/textarea/textarea";
import PublisherSteady from "./PublisherSteady";

export interface ChineseDraft {
  title: string;
  text: string;
  /** Free text such as "#生活美学 #旅行", parsed when sent. */
  topics: string;
}
interface Props {
  value: ChineseDraft;
  onChange: (value: ChineseDraft) => void;
  onTranslate: () => void;
  translating: boolean;
  canTranslate: boolean;
  disabled: boolean;
  /** The composer's Chinese version of the video. */
  children?: ReactNode;
  /** Xiaohongshu's place field, shown under the title. */
  place?: ReactNode;
}
/** Xiaohongshu publishes its own Simplified Chinese title, text and topics. */
export default function PublisherChinese({
  value,
  onChange,
  onTranslate,
  translating,
  canTranslate,
  disabled,
  children,
  place,
}: Props) {
  const set = (patch: Partial<ChineseDraft>) => onChange({ ...value, ...patch });
  const titleLength = xiaohongshuTitleLength(value.title);
  // Topics count toward the text limit, so the counter includes them.
  const zh = { title: value.title, text: value.text, topics: parseTags(value.topics) };
  const text = usage("xiaohongshu", renderVariant("xiaohongshu", { title: "", caption: "", zh }))[1];
  return (
    <fieldset className="publisher-zh publisher-group">
      <legend>
        Chinese<span className="publisher-for"> · Xiaohongshu</span>
      </legend>
      <Button variant="secondary" size="sm" disabled={disabled || translating || !canTranslate} onClick={onTranslate}>
        <PublisherSteady among={["Translate again"]}>
          {translating ? "Translating…" : value.title || value.text ? "Translate again" : "Translate"}
        </PublisherSteady>
      </Button>
      {children}
      <div className="publisher-field">
        <Input
          label="Title"
          value={value.title}
          maxLength={100}
          disabled={disabled}
          onChange={(e) => set({ title: e.target.value })}
        />
        <small className="publisher-count" data-over={titleLength > 20}>
          <PublisherSteady among={["00 / 20"]}>{`${titleLength} / 20`}</PublisherSteady>
        </small>
      </div>
      {place}
      <div className="publisher-field">
        <Textarea
          label="Text"
          value={value.text}
          maxLength={5000}
          rows={5}
          disabled={disabled}
          onChange={(e) => set({ text: e.target.value })}
        />
        <small className="publisher-count" data-over={text.used > text.limit}>
          <PublisherSteady among={[`0000 / ${text.limit}`]}>{`${text.used} / ${text.limit}`}</PublisherSteady>
        </small>
      </div>
      <div className="publisher-field">
        <Input
          label="Topics"
          value={value.topics}
          maxLength={500}
          disabled={disabled}
          onChange={(e) => set({ topics: e.target.value })}
          placeholder="#生活美学 #旅行"
        />
      </div>
    </fieldset>
  );
}
