import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import quote, urlsplit

kind, tag, directory = sys.argv[1:]
match = re.fullmatch(r'(v|console-v)(\d+\.\d+\.\d+)', tag)
if not match or {'v': 'desktop', 'console-v': 'server'}[match[1]] != kind:
    raise SystemExit('Expected a stable release tag for the selected channel')
version = match[2]
assets = Path(directory)
bucket = os.environ['R2_BUCKET']
endpoint = os.environ['R2_ENDPOINT']
public = 'https://downloads.dsmatrix.app'


def s3(*args):
    return subprocess.check_output(['aws', '--endpoint-url', endpoint, '--region', 'auto', *args], text=True)


def digest(stream):
    return hashlib.file_digest(stream, 'sha256').hexdigest()


def object_bytes(path):
    with path.open('rb') as stream:
        return digest(stream)


def upload(path, key, cache):
    options = ['--cache-control', cache, '--only-show-errors']
    if path.suffix == '.json':
        options += ['--content-type', 'application/json']
    s3('s3', 'cp', str(path), f's3://{bucket}/{key}', *options)


def verify(key, expected):
    with subprocess.Popen(['curl', '-fsS', '--max-time', '240', f'{public}/{key}'], stdout=subprocess.PIPE) as response:
        actual = digest(response.stdout)
        if response.wait() or actual != expected:
            raise RuntimeError(f'Download verification failed for {key}')
    print(f'Verified {key}', flush=True)


def versions(prefix):
    result = json.loads(s3('s3api', 'list-objects-v2', '--bucket', bucket, '--prefix', prefix))
    return result.get('Contents', [])


def numeric(version):
    return tuple(map(int, version.split('.')))


if kind == 'desktop':
    checksums = assets / 'SHA256SUMS.txt'
    expected_names = {f'dsmatrix-{version}-{suffix}' for suffix in (
        'mac-arm64.dmg', 'mac-x64.dmg', 'win-x64.exe', 'linux-amd64.deb', 'linux-x86_64.AppImage',
    )}
    checks = {name.removeprefix('./'): checksum for checksum, name in
              (line.split(maxsplit=1) for line in checksums.read_text().splitlines())}
    if set(checks) != expected_names:
        raise SystemExit(f'Unexpected desktop assets in {checksums}')
    feed = json.loads((assets / 'dsmatrix-latest.json').read_text())
    if feed['version'] != version or len(feed['platforms']) != len(expected_names):
        raise SystemExit('Incorrect desktop update feed version or platform list')
    feed_names = {Path(urlsplit(entry['url']).path).name: entry['sha256'] for entry in feed['platforms'].values()}
    if feed_names != checks:
        raise SystemExit('Update feed and release checksums differ')
    revision = object_bytes(checksums)
    files = sorted(expected_names) + [checksums.name]
else:
    package = f'DSMatrix-Server-{version}-linux-amd64-offline.tar.gz'
    revision = object_bytes(assets / package)
    checksum = assets / f'{package}.sha256'
    checksum.write_text(f'{revision}  {package}\n')
    checks = {package: revision}
    files = [package, checksum.name]
    feed = {'version': version, 'platform': 'linux/amd64', 'sha256': revision}

prefix = f'{kind}/{tag}/{revision[:16]}'
marker = 'dsmatrix-latest.json' if kind == 'desktop' else 'latest.json'
for name in files:
    if not (assets / name).is_file() or (name in checks and object_bytes(assets / name) != checks[name]):
        raise SystemExit(f'Invalid release file: {name}')
existing = {entry['Key']: entry['Size'] for entry in versions(f'{kind}/')}
new_size = sum((assets / name).stat().st_size for name in files if f'{prefix}/{quote(name)}' not in existing)
budget = 7_000_000_000 if kind == 'desktop' else 1_000_000_000
if sum(existing.values()) + new_size > budget:
    raise SystemExit(f'{kind} publishing would exceed its {budget}-byte storage budget')

for name in files:
    key = f'{prefix}/{quote(name)}'
    if key not in existing:
        upload(assets / name, key, 'public,max-age=3600,immutable')
    verify(key, checks[name] if name in checks else object_bytes(assets / name))

if kind == 'desktop':
    for entry in feed['platforms'].values():
        name = Path(urlsplit(entry['url']).path).name
        entry['url'] = f'{public}/{prefix}/{quote(name)}'
    feed['checksumsUrl'] = f'{public}/{prefix}/SHA256SUMS.txt'
else:
    feed['url'] = f'{public}/{prefix}/{package}'
    feed['checksumsUrl'] = feed['url'] + '.sha256'

root_key = f'{kind}/{marker}'
release_feed = assets / f'r2-{marker}'
release_feed.write_text(json.dumps(feed, ensure_ascii=False) + '\n')
if kind == 'desktop':
    upload(release_feed, f'{prefix}/{marker}', 'public,max-age=3600')
    verify(f'{prefix}/{marker}', object_bytes(release_feed))
if root_key in existing:
    current = json.loads(subprocess.check_output(
        ['curl', '-fsS', '--max-time', '30', f'{public}/{root_key}']))['version']
    if numeric(current) > numeric(version):
        print(f'{kind} {current} remains current; skipped promotion of {version}')
        sys.exit(0)
upload(release_feed, root_key, 'no-store')
verify(root_key, object_bytes(release_feed))

objects = versions(f'{kind}/')
release_prefixes = {entry['Key'].split('/')[1] for entry in objects if entry['Key'].count('/') >= 3}
previous = sorted((item for item in release_prefixes if numeric(item.split('v')[-1]) < numeric(version)),
                  key=lambda item: numeric(item.split('v')[-1]), reverse=True)[:1]
for entry in objects:
    key = entry['Key']
    if key.count('/') < 3:
        continue
    release = key.split('/')[1]
    if numeric(release.split('v')[-1]) > numeric(version) or release in previous or key.startswith(prefix + '/'):
        continue
    s3('s3api', 'delete-object', '--bucket', bucket, '--key', key)
print(f'{kind} {version}: {public}/{root_key}')
