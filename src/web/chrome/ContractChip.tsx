import type { ContractState, ContractStatus } from "../../shared/protocol";

const STEPS: { state: ContractState; label: string }[] = [
  { state: "agreed", label: "Agreed" },
  { state: "built", label: "Built" },
  { state: "compared", label: "Compared" },
  { state: "approved", label: "Approved" },
];
const ORDER: ContractState[] = ["proposed", "agreed", "built", "compared", "approved"];

/** Stages reached and stages left, Proposed → Agreed → Built → Compared → Approved: built is ✓3 ○2. */
export function contractSteps(contract: ContractStatus): { done: number; left: number } {
  const done = ORDER.indexOf(contract.state) + 1;
  return { done, left: ORDER.length - done };
}

/** The contract in a few characters, as the chip and the phone's ⋯ menu show it: `✓3 ○2`. */
export function contractLine(contract: ContractStatus): string {
  const { done, left } = contractSteps(contract);
  const line = left > 0 ? `✓${done} ○${left}` : `✓${done}`;
  return contract.recorded ? `${line} · Saved` : line;
}

/** Header chip: how many stages the current build contract has passed, with the stage names in its title. */
export function ContractChip({ contract, onSave }: { contract: ContractStatus; onSave?: (screen: string) => void }) {
  const { done, left } = contractSteps(contract);
  const stage = STEPS.find((s) => s.state === contract.state)?.label ?? "Proposed";
  const title =
    contract.state === "proposed"
      ? `Build contract for ${contract.screen}: Proposed, ${contract.open} of ${contract.rows} rows need a change (Proposed → Agreed → Built → Compared → Approved)`
      : `Build contract for ${contract.screen}: ${stage} (Proposed → Agreed → Built → Compared → Approved)${contract.recorded ? `, decision saved to ${contract.recorded}` : ""}`;
  const canSave = contract.state === "approved" && !contract.recorded && onSave;
  return (
    <span className="contract-chip" title={title} aria-label={title} data-state={contract.state}>
      <span className="contract-label">contract</span>
      <span className="contract-step done">✓{done}</span>
      {left > 0 && <span className="contract-step">○{left}</span>}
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
