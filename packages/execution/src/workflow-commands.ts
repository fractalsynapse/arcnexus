import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { workflowInputs, workflowNames as names } from '../../architecture/src/index.js';
import type { CommandService } from './command-channel.js';

type Action = keyof typeof workflowInputs;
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
      const response = await actions[action](checked.data);
      const result = output(JSON.stringify(response));
      return action === 'expect' &&
        !!response &&
        typeof response === 'object' &&
        'regression' in response
        ? { ...result, confirmedRegression: String(checked.data.command) }
        : result;
    });
  }
  return commands;
}

function output(text: string) {
  return { stdout: text + '\n', stderr: '', status: 0 };
}
