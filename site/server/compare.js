import { compareParsedUpload as compare } from '../shared/compare.js';
import { workPartHash } from './original.js';

export const compareParsedUpload = (index, parsed) => compare(index, parsed, workPartHash);
