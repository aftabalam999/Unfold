// Decides which files are worth reading. Used by the browser (before a folder is sent)
// and by the server (after a repository is cloned), so both follow the same rules.

const IGNORED_DIRS = new Set([
  '.git', '.svn', '.hg', 'node_modules', 'bower_components', 'vendor', 'Pods', '.venv', 'venv',
  '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', 'site-packages',
  'dist', 'build', 'out', '.next', '.nuxt', '.output', '.svelte-kit', '.turbo', '.cache',
  '.parcel-cache', 'coverage', 'target', '.gradle', '.idea', '.dart_tool', 'DerivedData', '.expo',
  '.terraform', '.aws', '.ssh',
]);

const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|bmp|tiff?|psd|ai|sketch|fig|mp[34]|m4a|wav|ogg|flac|webm|mov|avi|woff2?|ttf|otf|eot|zip|gz|tgz|bz2|xz|7z|rar|jar|war|class|exe|dll|so|dylib|a|o|obj|bin|dat|db|sqlite3?|pdf|docx?|xlsx?|pptx?|pyc|wasm|onnx|pt|pth|h5|pkl|parquet|npy|keystore|jks)$/i;

const GENERATED = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|poetry\.lock|uv\.lock|Pipfile\.lock|Cargo\.lock|composer\.lock|Gemfile\.lock|go\.sum|pubspec\.lock|Podfile\.lock)$|\.min\.(js|css)$|\.(map|snap)$/i;

// Files that usually hold passwords or keys. They are listed by name and never opened.
const SECRET = /(^|\/)(\.env(\.[^/]*)?|\.npmrc|\.pypirc|\.netrc|\.htpasswd|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?|secrets?\.(json|ya?ml|toml)|service-?account[^/]*\.json|[^/]*\.(pem|key|p12|pfx|tfvars|tfstate))$/i;
const SECRET_TEMPLATE = /\.env\.(example|sample|template|dist)$/i;

export const MAX_FILE_BYTES = 400_000;
export const MAX_TOTAL_BYTES = 40_000_000;
export const MAX_FILES = 20_000;

export const isIgnoredDir = (name) => IGNORED_DIRS.has(name);
export const isIgnoredPath = (path) => path.split('/').slice(0, -1).some(isIgnoredDir);

/** 'read' | 'secret' | 'binary' | 'generated' | 'large' */
export function fileStatus(path, size) {
  if (SECRET.test(path) && !SECRET_TEMPLATE.test(path)) return 'secret';
  if (BINARY.test(path)) return 'binary';
  if (GENERATED.test(path)) return 'generated';
  if (size > MAX_FILE_BYTES) return 'large';
  return 'read';
}
