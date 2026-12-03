import type { ContractState, ContractStatus } from "../../server/protocol";

const STEPS: { state: ContractState; label: string }[] = [
  { state: "agreed", label: "Agreed" },
  { state: "built", label: "Built" },
  { state: "compared", label: "Compared" },
  { state: "approved", label: "Approved" },
];
const ORDER: ContractState[] = ["proposed", "agreed", "built", "compared", "approved"];

/** Header chip: where the current build contract stands, Agreed → Built → Compared → Approved. */
export function ContractChip({ contract }: { contract: ContractStatus }) {
  const at = ORDER.indexOf(contract.state);
  const title =
    contract.state === "proposed"
      ? `Build contract for ${contract.screen}: ${contract.open} of ${contract.rows} rows need a change`
      : `Build contract for ${contract.screen}: ${contract.state}`;
  return (
    <span className="contract-chip" title={title} aria-label={title} data-state={contract.state}>
      {contract.state === "proposed" && <span className="contract-step open">{contract.open} open</span>}
      {STEPS.map((s, i) => (
        <span key={s.state} className={ORDER.indexOf(s.state) <= at ? "contract-step done" : "contract-step"}>
          {i > 0 && <span className="contract-arrow">→</span>}
          {s.label}
        </span>
      ))}
    </span>
  );
}
