import { createContext, use, type ReactNode } from 'react';
import type { AppCommand } from './commands';

const Ctx = createContext<readonly AppCommand[]>([]);
export function CommandsProvider({ commands, children }: { commands: readonly AppCommand[]; children: ReactNode }) {
  return <Ctx value={commands}>{children}</Ctx>;
}
export const useCommands = () => use(Ctx);
export const useCommand = (id: string) => use(Ctx).find(c => c.id === id);
