import { readFileSync } from 'node:fs'
import { buildGraph, findRoute, pointsFor } from '../app/route.js'

export const data = JSON.parse(readFileSync(new URL('../app/data.json', import.meta.url)))
export const graph = buildGraph(data)
// Names repeat across valleys, so look in Alta Badia unless asked otherwise.
const named = list => (n, v = '3') => data[list].find(w => w.name === n && (w.v ?? '3') === v)
export const lift = named('lifts'), piste = named('pistes'), place = named('places')
export const inValley = (list, v = '3') => data[list].filter(w => (w.v ?? '3') === v)
export const go = (a, b, opts) => findRoute(graph, pointsFor(graph, a), pointsFor(graph, b), opts)
export const names = r => r.steps.map(s => s.name)
