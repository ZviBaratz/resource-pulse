// A file system made of tables, for the rows that give the cockpit's sources their IO: file texts, modification times
// and directory listings by path, with every read, stat and listing recorded.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

/**
 * @param {string} path - A path.
 * @returns {GLib.Error} What Gio throws for a path that does not exist.
 */
export function notFoundError(path) {
    return new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND, `${path}: No such file or directory`);
}

/**
 * A fake file system. A row changes what exists through the tables it passed.
 *
 * @param {object} tables - What exists.
 * @param {Object<string, string>} [tables.files] - File texts by path.
 * @param {Object<string, number>} [tables.mtimesUsec] - Modification times by path.
 * @param {Object<string, string[]>} [tables.directories] - Entry names by directory path.
 * @returns {object} `{readFile, statFile, listDirectory, readPaths, statPaths, listedPaths}`.
 */
export function fakeFileSystem({files = {}, mtimesUsec = {}, directories = {}}) {
    const readPaths = [];
    const statPaths = [];
    const listedPaths = [];
    return {
        readPaths, statPaths, listedPaths,
        readFile(path) {
            readPaths.push(path);
            if (!Object.hasOwn(files, path))
                throw notFoundError(path);
            return files[path];
        },
        statFile(path) {
            statPaths.push(path);
            return Object.hasOwn(mtimesUsec, path) ? mtimesUsec[path] : null;
        },
        listDirectory(path) {
            listedPaths.push(path);
            if (!Object.hasOwn(directories, path))
                throw notFoundError(path);
            return directories[path];
        },
    };
}
