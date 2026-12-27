import { readFileSync } from 'node:fs'
import { buildGraph, findRoute, pointsFor } from '../app/route.js'

export const data = JSON.parse(readFileSync(new URL('../app/data.json', import.meta.url)))
export const graph = buildGraph(data)
export const lift = n => data.lifts.find(l => l.name === n)
export const piste = n => data.pistes.find(p => p.name === n)
export const place = n => data.places.find(p => p.name === n)
export const go = (a, b, opts) => findRoute(graph, pointsFor(graph, a), pointsFor(graph, b), opts)
export const names = r => r.steps.map(s => s.name)
