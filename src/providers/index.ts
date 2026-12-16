import { chatgpt } from './chatgpt'
import { claude } from './claude'
import { gemini } from './gemini'
import { deepseek } from './deepseek'
import { manus } from './manus'
import type { Provider } from '../shared/model'
import type { Site } from './dom'
export const sites: Record<Provider, Site> = { chatgpt, claude, gemini, deepseek, manus }
