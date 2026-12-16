import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { workflowInputs } from '../../architecture/src/index.js';
import type { CommandService } from './command-channel.js';

type Action = keyof typeof workflowInputs;
export const names: Record<Action, string> = {
  edit: 'arc-edit',
  question: 'arc-question',
  supplier: 'arc-supplier',
  escalate: 'arc-escalate',
  research: 'arc-research request',
  archive: 'arc-research archive',
};
const validator = new AjvJsonSchemaValidator();
type Input = Record<string, unknown>;

/** Only trusted callbacks carry activity identity. Arguments never select a principal or service. */
export function workflowCommands(
  authorize: (action: Action) => void,
  actions: Record<Action, (input: Input) => unknown>,
) {
  const commands = new Map<string, CommandService>();
  for (const action of Object.keys(names) as Action[]) {
    const { description, inputSchema } = workflowInputs[action];
    const validate = validator.getValidator<Input>(inputSchema);
    const usage =
      names[action] + " '<JSON>' or --stdin\n" + description + '\n' + JSON.stringify(inputSchema);
    commands.set(names[action], async (args) => {
      if (args.length !== 1) throw new Error(usage);
      if (args[0] === '--help' || args[0] === '-h') return output(usage);
      const checked = validate(JSON.parse(args[0]!));
      if (!checked.valid) throw new Error(checked.errorMessage);
      authorize(action);
      return output(JSON.stringify(await actions[action](checked.data)));
    });
  }
  return commands;
}

function output(text: string) {
  return { stdout: text + '\n', stderr: '', status: 0 };
}
