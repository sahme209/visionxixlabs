/** One line under the runbook composer that says why Send is or isn't available. */
export interface BotSendFacts {
  sending: boolean; preparingSend: boolean; loading: boolean; enabled: boolean; uncertain: boolean;
  checking: boolean; hasModel: boolean; blocked: boolean; conflict: boolean; busy: boolean;
  /** The send holding Send back finished with an unconfirmed result, which only needs keeping on record. */
  unconfirmed?: boolean;
}

export function botSendStatus(f: BotSendFacts): string {
  if (f.sending) return "Sending…";
  if (f.preparingSend) return "Saving exact instruction…";
  if (f.loading) return "Checking AI setup…";
  if (!f.enabled) return "Draft · AI sending is not set up";
  if (f.checking) return "Checking the last send…";
  if (f.uncertain && f.unconfirmed) return "An earlier send's result is unconfirmed · press Keep record below to send again";
  if (f.uncertain) return "Waiting on the last send · its status is below";
  if (f.blocked) return "This task has an unconfirmed earlier send";
  if (f.conflict) return "Changed elsewhere · reopen the runbook to send";
  if (!f.hasModel) return "Choose an available model above to send";
  if (f.busy) return "Working…";
  return "Instruction ready";
}
