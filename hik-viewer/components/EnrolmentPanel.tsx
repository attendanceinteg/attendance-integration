"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Modal, ConfirmModal } from "@/components/Modal";
import { buttonClass, dangerButtonClass, ghostButtonClass, inputClass, labelClass } from "@/components/ui";

interface LiveCredentials {
  employeeNo: string;
  onDevice: boolean;
  faces: number;
  cards: { cardNo: string; cardType?: string }[];
}

interface Props {
  employeeNo: string;
  fullname: string;
  onClose: () => void;
  /** Called after any change, so the list behind the panel reflects it. */
  onChanged: () => void;
}

/**
 * Credential enrolment for one person, talking to the live terminal.
 *
 * Every action here goes dashboard -> hik-agent -> device. The dashboard never
 * speaks ISAPI itself: the terminal is single-threaded and locks the admin
 * account for ~30 minutes after a handful of refused logins, so all traffic has
 * to funnel through the one serialized client in the agent.
 */
export function EnrolmentPanel({ employeeNo, fullname, onClose, onChanged }: Props) {
  const [credentials, setCredentials] = useState<LiveCredentials | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [cardNo, setCardNo] = useState("");
  const [confirmFaceDelete, setConfirmFaceDelete] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/staff/${encodeURIComponent(employeeNo)}/credentials`);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not read credentials");
      setCredentials(body.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not reach the terminal");
    } finally {
      setLoading(false);
    }
  }, [employeeNo]);

  useEffect(() => {
    // Deferred rather than called straight from the effect body: `load` sets
    // state, and doing that synchronously on mount cascades an extra render.
    void Promise.resolve().then(load);
  }, [load]);

  /** Runs one device action, then re-reads the live state rather than guessing it. */
  const run = async (
    label: string,
    request: () => Promise<Response>,
    successMessage: string
  ) => {
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      const response = await request();
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        // The device's own reason is the actionable half — "lowFaceQuality"
        // tells whoever is enrolling to retake the photo.
        throw new Error([body.error, body.hint].filter(Boolean).join(" "));
      }
      setNotice(successMessage);
      await load();
      onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The terminal refused the change");
    } finally {
      setBusy(null);
    }
  };

  const uploadFace = async (file: File) => {
    const image = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Could not read that file"));
      reader.readAsDataURL(file);
    });

    await run(
      "face",
      () =>
        fetch(`/api/staff/${encodeURIComponent(employeeNo)}/face`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ image, contentType: file.type || "image/jpeg" }),
        }),
      "Face enrolled. They can clock in with it now."
    );

    if (fileRef.current) fileRef.current.value = "";
  };

  const total = credentials ? credentials.faces + credentials.cards.length : 0;

  return (
    <Modal isOpen onClose={onClose} title={`Credentials — ${fullname}`} size="lg">
      <div className="space-y-5">
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Employee number <span className="font-mono">{employeeNo}</span>. Read live from the
          terminal.
        </p>

        {loading && <p className="text-sm text-zinc-500 dark:text-zinc-400">Reading the terminal…</p>}

        {error && (
          <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
            {error}
          </p>
        )}

        {notice && (
          <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800 dark:bg-green-950 dark:text-green-300">
            {notice}
          </p>
        )}

        {credentials && !credentials.onDevice && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            This employee number does not exist on the terminal, so nothing can be enrolled
            against it. Re-create them from the staff list first.
          </p>
        )}

        {credentials && credentials.onDevice && total === 0 && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            No credentials enrolled. The terminal knows this person&apos;s name but has nothing to
            recognise them by — every time they try to clock in, it records an event with no
            employee number and no attendance can be derived from it.
          </p>
        )}

        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-black dark:text-zinc-50">Face</h3>
          {credentials && (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {credentials.faces > 0
                ? `${credentials.faces} face enrolled.`
                : "No face enrolled."}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png"
              disabled={busy !== null || !credentials?.onDevice}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void uploadFace(file);
              }}
              className="text-sm text-zinc-600 file:mr-3 file:rounded-md file:border-0 file:bg-black file:px-3 file:py-2 file:text-sm file:font-medium file:text-white dark:text-zinc-400 dark:file:bg-white dark:file:text-black"
            />
            {credentials && credentials.faces > 0 && (
              <button
                type="button"
                className={dangerButtonClass}
                disabled={busy !== null}
                onClick={() => setConfirmFaceDelete(true)}
              >
                Remove face
              </button>
            )}
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            A clear, front-facing photo of one person, well lit, whole head visible. The terminal
            runs its own face detection and refuses anything it cannot use — it will say why.
            The photo is sent to the device and is not stored in this database.
          </p>
          {busy === "face" && (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Sending to the terminal — it does the face detection itself and can take a few
              seconds.
            </p>
          )}
        </section>

        <section className="space-y-2 border-t border-black/[.08] pt-4 dark:border-white/[.145]">
          <h3 className="text-sm font-semibold text-black dark:text-zinc-50">Cards</h3>
          {credentials && credentials.cards.length === 0 && (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">No card assigned.</p>
          )}
          {credentials && credentials.cards.length > 0 && (
            <ul className="space-y-1">
              {credentials.cards.map((card) => (
                <li
                  key={card.cardNo}
                  className="flex items-center justify-between rounded-md border border-black/[.08] px-3 py-2 text-sm dark:border-white/[.145]"
                >
                  <span className="font-mono text-black dark:text-zinc-50">{card.cardNo}</span>
                  <button
                    type="button"
                    className={dangerButtonClass}
                    disabled={busy !== null}
                    onClick={() =>
                      run(
                        `card-${card.cardNo}`,
                        () =>
                          fetch(
                            `/api/staff/${encodeURIComponent(employeeNo)}/cards/${encodeURIComponent(card.cardNo)}`,
                            { method: "DELETE" }
                          ),
                        "Card removed."
                      )
                    }
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label className={labelClass} htmlFor="cardNo">
                Card number
              </label>
              <input
                id="cardNo"
                type="text"
                inputMode="numeric"
                value={cardNo}
                onChange={(event) => setCardNo(event.target.value.replace(/\D/g, ""))}
                placeholder="Digits as printed on the card"
                className={inputClass}
                disabled={!credentials?.onDevice}
              />
            </div>
            <button
              type="button"
              className={buttonClass}
              disabled={busy !== null || !cardNo || !credentials?.onDevice}
              onClick={() =>
                run(
                  "add-card",
                  () =>
                    fetch(`/api/staff/${encodeURIComponent(employeeNo)}/cards`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ cardNo }),
                    }),
                  "Card assigned."
                ).then(() => setCardNo(""))
              }
            >
              Assign
            </button>
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            A useful second credential: it keeps someone able to clock in when face recognition
            struggles, and it is the only one that can be enrolled without them present.
          </p>
        </section>

        <div className="flex justify-end gap-2 border-t border-black/[.08] pt-4 dark:border-white/[.145]">
          <button type="button" className={ghostButtonClass} onClick={onClose}>
            Done
          </button>
        </div>
      </div>

      <ConfirmModal
        isOpen={confirmFaceDelete}
        onClose={() => setConfirmFaceDelete(false)}
        onConfirm={() => {
          setConfirmFaceDelete(false);
          void run(
            "delete-face",
            () =>
              fetch(`/api/staff/${encodeURIComponent(employeeNo)}/face`, { method: "DELETE" }),
            "Face removed."
          );
        }}
        title="Remove face"
        message={`Delete ${fullname}'s enrolled face from the terminal? They will not be able to clock in with it until a new photo is enrolled.`}
        confirmText="Remove"
        variant="danger"
      />
    </Modal>
  );
}
