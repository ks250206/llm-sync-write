import { useRef, useState } from "react";
import {
  ArrowDownToLine,
  Archive,
  FileText,
  FolderOpen,
  History,
  Plus,
  RotateCcw,
} from "lucide-react";
import { Dialog } from "./Dialog";
import {
  download,
  maxSnapshots,
  packProject,
  unpackProject,
  type Project,
  type Snapshot,
} from "./project";

export function HistoryDialog({
  items,
  add,
  restore,
  close,
}: {
  items: Snapshot[];
  add: (name: string) => void;
  restore: (s: Snapshot) => void;
  close: () => void;
}) {
  const [name, setName] = useState("");
  return (
    <Dialog title="スナップショット" close={close}>
      <div className="dialog-body">
        <form
          className="snapshot-form"
          onSubmit={(e) => {
            e.preventDefault();
            add(name.trim() || "手動保存");
            setName("");
          }}
        >
          <label>
            現在の原稿を保存
            <input
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="名前（任意）"
            />
          </label>
          <button className="primary-button">
            <Plus size={15} />
            保存
          </button>
        </form>
        <p className="field-note">
          ここで保存したものは、最新 {maxSnapshots}{" "}
          件を保持します。編集前や候補の適用前にも原稿を自動で記録し、こちらも最新 {maxSnapshots}{" "}
          件を保持します。自動の記録が増えても、保存したものは消えません。
        </p>
        {items.length === 0 && (
          <p className="field-note">
            <History size={15} />
            保存された履歴はまだありません。
          </p>
        )}
        {/* What the author saved comes first: the automatic records would bury it. */}
        {(
          [
            ["保存したもの", items.filter((s) => s.manual)],
            ["自動の記録", items.filter((s) => !s.manual)],
          ] as const
        ).map(
          ([heading, group]) =>
            group.length > 0 && (
              <section key={heading} className="history-list" aria-label={heading}>
                <h3>{heading}</h3>
                {group.map((s) => (
                  <details key={s.id}>
                    <summary>
                      <b>{s.label}</b>
                      <time dateTime={s.date}>{new Date(s.date).toLocaleString("ja-JP")}</time>
                    </summary>
                    <div className="history-detail">
                      <strong>{s.draft.title}</strong>
                      {(["ja", "en"] as const).map((l) => (
                        <p key={l} lang={l}>
                          {s.draft[l] || "（空欄）"}
                        </p>
                      ))}
                      <button className="outline-button" onClick={() => restore(s)}>
                        <RotateCcw size={14} />
                        この状態に戻す
                      </button>
                    </div>
                  </details>
                ))}
              </section>
            ),
        )}
      </div>
    </Dialog>
  );
}
export function FilesDialog({
  value,
  replace,
  close,
  notify,
  undo,
}: {
  undo: (() => void) | null;
  value: Project;
  replace: (p: Project) => void;
  close: () => void;
  notify: (s: string) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [incoming, setIncoming] = useState<Project | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const filename = value.draft.title || "無題の原稿";
  async function exportFile() {
    setBusy(true);
    setError("");
    try {
      download(await packProject(value), filename + ".syncwrite.json.gz");
      notify("プロジェクトを書き出しました");
    } catch {
      setError("圧縮ファイルを作成できませんでした。");
    } finally {
      setBusy(false);
    }
  }
  async function read(file: File) {
    setError("");
    setBusy(true);
    setIncoming(null);
    try {
      setIncoming(await unpackProject(file));
    } catch (e) {
      setError(e instanceof Error ? e.message : "ファイルを読み込めませんでした。");
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = "";
    }
  }
  return (
    <Dialog title="インポート・エクスポート" close={close}>
      <div className="dialog-body file-body">
        <button disabled={busy} className="file-action" onClick={() => void exportFile()}>
          <Archive size={20} />
          <span>
            <b>プロジェクトを書き出し</b>
            <small>日英の原稿・AI 設定・履歴を圧縮 JSON で保存</small>
          </span>
          <ArrowDownToLine size={16} />
        </button>
        <button
          disabled={busy}
          className="file-action"
          onClick={() => {
            download(
              new Blob(
                [
                  value.draft.title +
                    "\n\n日本語\n\n" +
                    value.draft.ja +
                    "\n\nEnglish\n\n" +
                    value.draft.en +
                    "\n",
                ],
                { type: "text/plain;charset=utf-8" },
              ),
              filename + ".txt",
            );
            notify("本文を書き出しました");
          }}
        >
          <FileText size={20} />
          <span>
            <b>本文を書き出し</b>
            <small>日英の原稿をプレーンテキストで保存</small>
          </span>
          <ArrowDownToLine size={16} />
        </button>
        <button disabled={busy} className="file-action" onClick={() => ref.current?.click()}>
          <FolderOpen size={20} />
          <span>
            <b>プロジェクトを読み込み</b>
            <small>SyncWrite の .json.gz ファイルを選択</small>
          </span>
        </button>
        <input
          hidden
          ref={ref}
          type="file"
          accept=".gz,application/gzip,application/x-gzip"
          aria-label="圧縮プロジェクト"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void read(f);
          }}
        />
        {undo && (
          <button className="outline-button" onClick={undo}>
            <RotateCcw size={14} />
            読み込み前のプロジェクトに戻す
          </button>
        )}
        {error && (
          <p role="alert" className="file-error">
            {error}
          </p>
        )}
        {incoming && (
          <div className="import-preview">
            <b>{incoming.draft.title || "無題の原稿"}</b>
            <p>
              {incoming.snapshots.length}{" "}
              件の履歴を含みます。原稿・設定・履歴を読み込みます。このページを閉じるまでは「ファイル」から読み込みを取り消せます。
            </p>
            <button className="primary-button" onClick={() => replace(incoming)}>
              このプロジェクトを読み込む
            </button>
          </div>
        )}
      </div>
    </Dialog>
  );
}
