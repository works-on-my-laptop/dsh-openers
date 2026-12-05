import { describe, expect, it } from 'vitest'
import { buildArgv, PATH_TOKEN } from '../src/shared/args'

const DIRECTORY = 'C:\\workspace\\demo'

describe('buildArgv (R01.13)', () => {
  it('replaces {path} at the start of an argument', () => {
    expect(buildArgv([PATH_TOKEN, '--new-window'], DIRECTORY)).toEqual([DIRECTORY, '--new-window'])
  })

  it('replaces {path} in the middle of an argument', () => {
    expect(buildArgv(['--folder', PATH_TOKEN, '--reuse-window'], DIRECTORY)).toEqual([
      '--folder',
      DIRECTORY,
      '--reuse-window',
    ])
  })

  it('replaces every occurrence, including more than one inside a single argument', () => {
    expect(buildArgv(['-a', PATH_TOKEN, '-b', PATH_TOKEN], DIRECTORY)).toEqual(['-a', DIRECTORY, '-b', DIRECTORY])
    expect(buildArgv([`--folder=${PATH_TOKEN}`], DIRECTORY)).toEqual([`--folder=${DIRECTORY}`])
    expect(buildArgv([`${PATH_TOKEN}/${PATH_TOKEN}`], DIRECTORY)).toEqual([`${DIRECTORY}/${DIRECTORY}`])
  })

  it('appends the directory once when no argument carries {path}', () => {
    expect(buildArgv([], DIRECTORY)).toEqual([DIRECTORY])
    expect(buildArgv(['--new-window'], DIRECTORY)).toEqual(['--new-window', DIRECTORY])
  })

  it('leaves arguments without the token untouched', () => {
    expect(buildArgv(['--wait', '--reuse-window'], DIRECTORY)).toEqual(['--wait', '--reuse-window', DIRECTORY])
  })
})
