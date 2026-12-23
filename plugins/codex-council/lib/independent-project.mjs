import { homedir } from 'node:os'
import { join } from 'node:path'
import { mkdirSync, mkdtempSync, lstatSync, rmdirSync } from 'node:fs'

// Only this server can provide a directory. Neither model output nor a client
// project name can become a path. Discard the empty directory on a failed commit.
export const allocateProject = Symbol('allocateProject')
export function withIndependentProject(action, commit, home = homedir()) {
  if (action.type !== 'confirmMessage' || !action.newProject) return commit()
  let directory
  action[allocateProject] = () => {
    const root = join(home, 'Sinan Projects')
    mkdirSync(root, { recursive: true, mode: 0o700 })
    if (!lstatSync(root).isDirectory()) throw Error('独立项目目录不可用，请检查 Sinan Projects。')
    directory = mkdtempSync(join(root, 'project-'))
    return directory
  }
  try {
    return commit()
  } catch (error) {
    if (directory) rmdirSync(directory)
    throw error
  } finally {
    delete action[allocateProject]
  }
}
