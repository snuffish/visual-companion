import type { ContractState, ContractStatus } from "../../shared/protocol";

const STEPS: { state: ContractState; label: string }[] = [
  { state: "agreed", label: "Agreed" },
  { state: "built", label: "Built" },
  { state: "compared", label: "Compared" },
  { state: "approved", label: "Approved" },
];
const ORDER: ContractState[] = ["proposed", "agreed", "built", "compared", "approved"];

/** Header chip: where the current build contract stands, Agreed → Built → Compared → Approved. */
export function ContractChip({ contract, onSave }: { contract: ContractStatus; onSave?: (screen: string) => void }) {
  const at = ORDER.indexOf(contract.state);
  const title =
    contract.state === "proposed"
      ? `Build contract for ${contract.screen}: ${contract.open} of ${contract.rows} rows need a change`
      : `Build contract for ${contract.screen}: ${contract.state}${contract.recorded ? `, decision saved to ${contract.recorded}` : ""}`;
  const canSave = contract.state === "approved" && !contract.recorded && onSave;
  return (
    <span className="contract-chip" title={title} aria-label={title} data-state={contract.state}>
      {contract.state === "proposed" && <span className="contract-step open">{contract.open} open</span>}
      {STEPS.map((s, i) => (
        <span key={s.state} className={ORDER.indexOf(s.state) <= at ? "contract-step done" : "contract-step"}>
          {i > 0 && <span className="contract-arrow">→</span>}
          {s.label}
        </span>
      ))}
      {contract.recorded && (
        <span className="contract-step done" title={`Decision record: ${contract.recorded}`}>
          · Saved
        </span>
      )}
      {canSave && contract.supersedes && (
        <span className="contract-step supersedes" title={`Saving marks decision record ${contract.supersedes} superseded by the new one; a card asks first.`}>
          · supersedes {contract.supersedes}
        </span>
      )}
      {canSave && (
        <button
          className="contract-save"
          title={`Write a decision record for this build to docs/decisions/ in the repository${contract.supersedes ? `, superseding ${contract.supersedes}` : ""}. You allow the folder once per repository; vc never commits it.`}
          onClick={() => onSave(contract.screen)}
        >
          Save to repo
        </button>
      )}
    </span>
  );
}
