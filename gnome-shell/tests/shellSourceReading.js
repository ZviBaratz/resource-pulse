// Reading the shell modules' own code under plain gjs, which cannot load St: a file's text, one of its functions or
// methods compiled from that text onto a stand-in, its exported functions or classes, one of its module constants
// evaluated from its text, and a stylesheet's rules.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const EXTENSION_DIRECTORY_URI =
    GLib.uri_resolve_relative(import.meta.url, '../extensions/resource-pulse@zvibaratz.github.io/', GLib.UriFlags.NONE);
const [EXTENSION_DIRECTORY_PATH] = GLib.filename_from_uri(EXTENSION_DIRECTORY_URI);
/** A JavaScript comment: a block, or a line's rest. */
export const JS_COMMENT_PATTERN = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const CSS_COMMENT_PATTERN = /\/\*[\s\S]*?\*\//g;
/** One CSS rule, comments removed: its selectors, then its declarations. */
const CSS_RULE_PATTERN = /([^{}]+)\{([^{}]*)\}/g;
/** A statement that ends a module constant's declaration at the module's own indent. */
const STATEMENT_END = ';';

/**
 * Reads a file of the extension as text.
 *
 * @param {string} fileName - Path relative to the extension directory.
 * @returns {string} Its contents.
 */
export function readExtensionFile(fileName) {
    const path = GLib.build_filenamev([EXTENSION_DIRECTORY_PATH, fileName]);
    const [, contentBytes] = Gio.File.new_for_path(path).load_contents(null);
    return new TextDecoder().decode(contentBytes);
}

/**
 * A function's or a method's text: from its declaration line to the first line that closes it at the declaration's
 * own indent, comments removed.
 *
 * @param {string} sourceText - The file's text.
 * @param {string} declarationLine - The declaration as it starts its line.
 * @returns {string} Its text; '' when there is no such declaration.
 */
export function methodBody(sourceText, declarationLine) {
    const lines = sourceText.split('\n');
    const startIndex = lines.findIndex(line => line.trimStart().startsWith(declarationLine));
    if (startIndex < 0)
        return '';
    const indent = lines[startIndex].length - lines[startIndex].trimStart().length;
    const closingLine = `${' '.repeat(indent)}}`;
    const endIndex = lines.findIndex((line, lineIndex) => lineIndex > startIndex && line === closingLine);
    return lines.slice(startIndex, endIndex < 0 ? undefined : endIndex + 1).join('\n')
        .replace(JS_COMMENT_PATTERN, '');
}

/**
 * Evaluates source text as one function of the names given, with those names' values.
 *
 * @param {string} functionBodyText - The function's body.
 * @param {Object<string, *>} scope - The names it reads, by name.
 * @returns {*} What the body returns.
 */
function evaluatedWithScope(functionBodyText, scope) {
    const scopeNames = Object.keys(scope);
    // The extension's own code, read from this repository's file and bound to the stand-in's names.
    // eslint-disable-next-line no-new-func
    const evaluate = new Function(...scopeNames, functionBodyText);
    return evaluate(...scopeNames.map(name => scope[name]));
}

/** What opens an asynchronous method's declaration. */
const ASYNC_PREFIX = 'async ';

/**
 * One function or method of a shell module, compiled from its own text with the names its body reads, to run on a
 * stand-in. A declaration the file does not have is refused by name.
 *
 * @param {string} sourceFile - Path relative to the extension directory.
 * @param {string} declarationLine - The declaration as it starts its line.
 * @param {string[]} parameterNames - Its parameters, as declared.
 * @param {Object<string, *>} scope - The names its body reads from the module, by name.
 * @returns {Function} The function, to be called with the stand-in as this.
 */
export function compiledMethodOf(sourceFile, declarationLine, parameterNames, scope) {
    const methodText = methodBody(readExtensionFile(sourceFile), declarationLine);
    if (methodText === '')
        throw new Error(`${sourceFile} declares nothing that starts with: ${declarationLine}`);
    const bodyText = methodText.split('\n').slice(1, -1).join('\n');
    const parameterList = parameterNames.join(', ');
    const functionKeyword = declarationLine.startsWith(ASYNC_PREFIX) ? `${ASYNC_PREFIX}function` : 'function';
    return evaluatedWithScope(`return ${functionKeyword} (${parameterList}) {\n${bodyText}\n};`, scope);
}

/**
 * One module constant of a shell module, evaluated from its own text with the names its value reads: from its
 * `const NAME = ` line to the first line at the module's indent that ends the statement. A constant the file does
 * not declare is refused by name.
 *
 * @param {string} sourceFile - Path relative to the extension directory.
 * @param {string} constantName - The constant's name.
 * @param {Object<string, *>} [scope] - The names its value reads, by name.
 * @returns {*} Its value.
 */
export function moduleConstantOf(sourceFile, constantName, scope = {}) {
    const lines = readExtensionFile(sourceFile).split('\n');
    const declarationStart = `const ${constantName} = `;
    const startIndex = lines.findIndex(line => line.startsWith(declarationStart));
    if (startIndex < 0)
        throw new Error(`${sourceFile} declares no module constant ${constantName}`);
    const endIndex = lines.findIndex((line, lineIndex) => lineIndex >= startIndex && !line.startsWith(' ') &&
        line.trimEnd().endsWith(STATEMENT_END));
    const declarationText = lines.slice(startIndex, endIndex + 1).join('\n').replace(JS_COMMENT_PATTERN, '');
    const valueText = declarationText.slice(declarationStart.length).trimEnd().slice(0, -STATEMENT_END.length);
    return evaluatedWithScope(`return (${valueText});`, scope);
}

/**
 * Each rule of a stylesheet's text, comments removed: its selectors, and its declarations one per line.
 *
 * @param {string} stylesheetText - The text.
 * @returns {Array<{selectors: string[], declarations: string[]}>} The rules, in order.
 */
export function stylesheetRulesOf(stylesheetText) {
    const uncommentedText = stylesheetText.replace(CSS_COMMENT_PATTERN, '');
    return [...uncommentedText.matchAll(CSS_RULE_PATTERN)].map(([, selectorText, declarationText]) => ({
        selectors: selectorText.split(',').map(selector => selector.trim()),
        declarations: declarationText.split('\n').map(line => line.trim()).filter(line => line !== ''),
    }));
}

/** An import statement of a shell module, over as many lines as it takes. */
const MODULE_IMPORT_PATTERN = /^import\s[\s\S]*?;$/gm;
/** What opens an exported function's declaration. */
const EXPORTED_FUNCTION_PATTERN = /^export (?:async )?function (\w+)\(/gm;
/** What opens an exported class's declaration. */
const EXPORTED_CLASS_PATTERN = /^export class (\w+) /gm;

/**
 * A shell module's exported functions, its own text run whole with its import statements taken out and the names they
 * bound handed in instead. A name it reads and is not handed fails the call that reads it.
 *
 * @param {string} sourceFile - Path relative to the extension directory.
 * @param {Object<string, *>} scope - What stands for each name the module imports.
 * @returns {Object<string, Function>} Its exported functions, by name.
 */
export function exportedFunctionsOf(sourceFile, scope) {
    const sourceText = readExtensionFile(sourceFile);
    const functionNames = [...sourceText.matchAll(EXPORTED_FUNCTION_PATTERN)].map(([, functionName]) => functionName);
    const moduleText = sourceText.replace(MODULE_IMPORT_PATTERN, '').replace(/^export /gm, '');
    const scopeNames = Object.keys(scope);
    // The extension's own module, read from this repository's file and bound to the given names.
    // eslint-disable-next-line no-new-func
    const makeFunctions = new Function(...scopeNames, `${moduleText}\nreturn {${functionNames.join(', ')}};`);
    return makeFunctions(...scopeNames.map(name => scope[name]));
}

/**
 * A shell module's exported classes, its own text run whole with its import statements taken out and the names they
 * bound handed in instead, as exportedFunctionsOf does. A name it reads and is not handed fails the call that reads
 * it.
 *
 * @param {string} sourceFile - Path relative to the extension directory.
 * @param {Object<string, *>} scope - What stands for each name the module imports, and for the shell's globals.
 * @returns {Object<string, Function>} Its exported classes, by name.
 */
export function exportedClassesOf(sourceFile, scope) {
    const sourceText = readExtensionFile(sourceFile);
    const classNames = [...sourceText.matchAll(EXPORTED_CLASS_PATTERN)].map(([, className]) => className);
    const moduleText = sourceText.replace(MODULE_IMPORT_PATTERN, '').replace(/^export /gm, '');
    const scopeNames = Object.keys(scope);
    // The extension's own module, read from this repository's file and bound to the given names.
    // eslint-disable-next-line no-new-func
    const makeClasses = new Function(...scopeNames, `${moduleText}\nreturn {${classNames.join(', ')}};`);
    return makeClasses(...scopeNames.map(name => scope[name]));
}
