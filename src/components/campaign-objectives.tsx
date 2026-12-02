import styles from "./campaign-objectives.module.css";

export function CampaignObjectives({
  guidance,
  editor,
  advisory,
  chatOpen,
}: {
  guidance: readonly string[];
  editor?: boolean;
  advisory?: boolean;
  chatOpen?: boolean;
}) {
  return (
    <details
      className={editor ? styles.editor : styles.player}
      data-graphics-advisory={advisory || undefined}
      data-chat-open={chatOpen || undefined}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <summary className={styles.summary}>Objectives</summary>
      <div
        className={styles.body}
        role="region"
        aria-label="Level objectives"
        tabIndex={0}
      >
        {guidance.length === 1 ? (
          <p>{guidance[0]}</p>
        ) : (
          <ul>
            {guidance.map((description, index) => (
              <li key={index}>{description}</li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}
