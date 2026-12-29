# Native project format

Pliant reads `.form` versions 1–31. Versions 1–2 store one sculpt
volume. Versions 3–23 add independent layers and successive metadata
features. Version 9 introduced STL reference assets. Version 10 introduced
layer parenting. The Phase 8.8e electronics enclosure uses version 19 for
associative attachments.

The writer uses the highest version required by the features present. Removing
the last layer annotation from an otherwise constrained enclosure returns it
to version 30 on its next save.

## Version 31 layer intent

A layer can carry an optional `semantics` object with exactly two fields.
`role` is one of `structure`, `support`, `fastener`, `opening`, `connector`,
`clearance`, `detail` or `other`. `purpose` holds a short description of the
layer's intended use. The reader and writer reject control characters and
require 1–240 characters after trimming surrounding whitespace.

```json
{ "semantics": { "role": "support", "purpose": "Keep the PCB 5 mm above the floor" } }
```

The existing hierarchy, feature and Boolean links retain all relationships.
Library import and duplication preserve the annotation text while remapping
those links. Manual saves and recovery checkpoints use the same metadata.
The field payloads and resource limits are unchanged.

The reader checks annotations before allocating the source grids. It rejects
an annotation under an older header and a version 31 archive without at
least one annotated layer. Untagged projects keep their earlier formats.

## Version 30 constrained enclosures

A constrained base stores one `assemblyPart.enclosure.constraints` object.
`componentId` identifies the board in `displayPreferences.components`, and
the board's `hostId` points back to that base. `centreXZ` controls centring in
the base frame. `gapMm` records the floor gap and `minWallMm` sets the minimum
nominal side-wall thickness. The archive retains the solved placement, linked
features and editable sources alongside the rules.

The reader rejects a v30 archive without constraints, a constraint on a lid,
constraints under an older header, and a nominal wall below the saved minimum.
Both save and open require an attached upright, full-size board with the
matching host and floor gap. The reader
checks the links before allocating the full source grids. Library duplication
and import remap the board ID, host ID and feature associations together.
Version 30 keeps the existing field payloads and allocation limits. Older
readers reject the archive.

Desktop downloads, Library saves and recovery checkpoints include the current
component snapshot. Headless callers saving an active editor should supply it
explicitly.

```ts
const { project, display } = layers;
const snapshot = display.snapshot(project.id, project.layerStack.layers);
const data = saveSculptProject(project, snapshot);
```

## Version 29 surface overlays

An overlay anchored at a picked surface adds a unit `normal` to the layer's
`detail` record in the host's local frame. Version 29 supports these anchors
on ordinary objects and enclosure parts. A face-only enclosure region still
requires just version 26 unless other features require a newer archive.

## Version 28 linked mounting posts

An enclosure with posts linked to a component stores the association in its
mounting definition. Library duplication and import remap the component and
part IDs. Version 28 also supports adaptive sculpt detail in the same project.
Older readers reject these files. Unlinked patterns keep their existing format.

## Version 27 adaptive sculpt detail

Adaptive detail on sparse clay requires at least version 27. Readers require
local detail data in v27 and apply the same sample and memory limits when
reading detail in later versions.

## Version 26 enclosure detail

Version 26 allows up to 40 modelling layers plus eight attached sparse
regions per project. Each record counts once even when hidden. Readers
check both counts before allocating fields and validate host links before
publication. Earlier file versions cannot store attached regions. All layers share
the same metadata, memory, geometry and archive budgets.

Projects with attached sculpt regions require at least v26 for Library saves, downloads and recovery.
The binary layout and page encoding match v25. Each region has a layer-level
`detail` object containing `hostId` and a signed `face` such as `-X`.
The host must be its direct enclosure parent. The sparse lattice is cubic,
with zero origin. The existing transform, visibility and union or difference
operation determine placement and contribution. The evaluator derives Boolean
operands from these links. They are never appended to the stored recipe.
Duplicate and import remap both IDs together. Older readers must reject v26
to avoid interpreting clay as a standalone part or a global cutter.

## Version 24 native storage

Without the newer features above, Pliant writes version 24 when every
layer uses dense or analytic storage and version 25 when any layer uses sparse
storage. New sculpt projects default to
sparse clay and offer explicit dense creation. Opening a file keeps its
original field backend.

The header is unchanged. It contains the eight-byte `FORMSDF\0` magic and
little-endian uint32 format version and UTF-8 JSON length. The JSON is at most
65,536 bytes. Binary sections follow as before, in order: packed Float32 LE
voxels, sparse masks, four premultiplied paint channels and references.
Offsets are relative to their binary section. A single archive can mix
analytic and voxel records.

- Voxel records carry the complete field and omit `source`. Their
  `voxelCount` is the lattice sample count.
- Analytic records have `voxelCount: 0` and use the current packed voxel
  offset. `source.encoding` is `primitive-sdf-v1`, `source.dimensions`
  gives physical dimensions in layer-local model units and
  `source.fingerprint` checks the ordered Float32 sample bit patterns.
  The fitted grid, source resolution, lattice origin, active primitive
  parameters and original parameters remain in normal layer metadata.
- IDs, order, local pose, hierarchy, Boolean relationships, visibility,
  lock state, assembly definitions and component associations use the
  existing metadata. World poses derive from the saved hierarchy.
  Mask and paint offsets and indices address the same lattice regardless
  of how its distance field was stored.

### Eligibility and reconstruction

The first encoding admits boxes including rounded prisms, circular cylinders
including tapered ends, spheres with equal axes, capsules and tori. A source
must have a dense centred fitted lattice at an odd resolution from 33³
through 63³, exact spacing and extent, and a sample-for-sample match with
the primitive evaluator including signed zero. The writer records a
32-bit FNV-style fingerprint over the Float32 words in x-fastest order.
The reader uses the same evaluator and checks the fingerprint before it
returns the reconstructed project. The fingerprint is an unkeyed integrity check for reconstruction.

Sculpts, tubes, text, ellipsoids, pyramids and tapered boxes keep voxel
data in this release. The eligible set bounds both samples and per-sample
CPU work. Sources failing the exact check use the v24 voxel payload when
their metadata and field pass existing validation. An inconsistent live
primitive definition and edited field is refused with the existing
cache-mismatch error. Clay edits made to a sculpt or baked field stay
voxel-backed.

A future evaluator change must retain the original reconstruction algorithm
for `primitive-sdf-v1` or introduce a new encoding and keep the old reader.
If a platform rebuilds different Float32 bits, open fails with a compatibility
error and keeps the previous project. Retain a full voxel archive when
interoperability with older builds or an untested platform is required.

### Resource admission and publication

- The archive limit remains 182,517,776 bytes. The 40 modelling layers share
  a 14,155,776-sample budget for dense and reconstructed fields. The maximum
  initial resolution is 192³ for dense fields and 383³ for sparse fields.
  Refined sparse copies use the existing signed page encoding, with at most
  13,824 resident pages per layer and 1,153 samples per expanded axis.
- Analytic reconstruction allows one full 63³ cache for each of the 40
  modelling layers (`40 × 63³ = 10,001,880` samples).
  Native saves, recovery and reopening share a 3,500,000-triangle limit
  across voxel-backed surfaces, including hidden operands and local detail.
  The file layout is unchanged. Older builds can reject files over their
  previous layer, grid or triangle limits.
  Analytic fields use validated primitive display meshes and share the
  existing editor geometry and export limits.
- The v24 decoder checks grids, declared sizes and offsets, graph and
  assembly metadata, display assets, and sparse-channel descriptors before
  allocating full lattices. Its 256 MiB admission estimate covers the
  input, dense field and scratch arrays, sparse pages and reference copies.
  The desktop open path also checks current and candidate tracked editor
  memory against 256 MiB while rebuilding viewport meshes. The current
  Boolean display cache can be evicted after validation and regenerated on
  rollback. The current source fields and Undo history remain available.
- Browser import, open and recovery decoding run in a dedicated Worker.
  Open reports completed layers, permits cancellation and publishes after
  candidate preparation. The abort path terminates the Worker or disposes
  the candidate. A recoverable assembly-preview failure is reported and the
  scene can open with its editable source geometry as in older formats.

## Version 25 sparse layers

The header and section order remain the same. Dense and analytic layer
records keep their v24 encodings, including when mixed with sparse layers.
A sparse layer has a `sparse` descriptor with `encoding: "sdf-pages-f32-le-v1"`,
`defaultValue` and `pageCount`. Version 1 of the page encoding requires the
exact positive Float32 value of four times the initial extent. The layer
retains its initial resolution, spacing, signed lattice minimum and current
dimensions in `grid`.

Each 2,060-byte record contains three signed little-endian int32 page
coordinates (X, Y, Z), then 512 little-endian Float32 samples in x-fastest
order. A page coordinate covers absolute sample indices `8p…8p+7`. The
initial layer origin anchors these indices for the life of the layer. Layer
ID and signed page coordinates identify a record. Records are unique and
ordered by signed Z, then Y, then X. `voxelOffset` and `voxelCount` are
32-bit word offsets and lengths inside the first binary section. The sparse
layer's count is `pageCount × 515`. Record ordinal `i` begins at byte
`16 + metadataLength + 4 × voxelOffset + 2060 × i`.

Absent pages and padding outside the declared lattice read the explicit
default. All stored finite Float32 bits, including signed zero and
non-default positive distances, round-trip. The reader rejects misplaced,
duplicate and reordered records, invalid padding or samples, nonpositive
outer faces, invalid lengths and trailing data. The existing aggregate
triangle limit counts candidate cells around negative pages. Dense and
analytic layers retain their aggregate sample budget. Each sparse layer may
address up to 1,153 samples per axis and hold up to 13,824 resident 8³ pages.
The editor creates 16-cell mesh-directory entries on demand, using signed
global block coordinates. The directory stores queued and surface state in
memory and is rebuilt from resident pages on reopen. All layers share the
existing archive-size and 256 MiB native memory admission limits. Sparse
decode charges stored data and page overhead independently of logical
extent. The page encoding and file version are unchanged. Older v25
editors can refuse large files that exceed their logical chunk limit.

The open worker validates each record in highly occupied layers and packs it
using one reusable Float32 page buffer. It transfers the packed payloads and
raw fallbacks to the editor, which hydrates them directly. Saving streams the
same independent Float32 records in signed address order. Editable admission reserves raw page
capacity for future writes. See [Phase 10.2](PHASE_10_2_EXACT_MASTERS.md). Library import
validates before publishing its independent entry. Rename and duplicate
preserve the binary records. Library revision checks and recovery checksum
and IndexedDB transactions apply to both native versions. Current recovery
checkpoints carry the complete archive and restored projects start fresh
Undo history.

### Migrating versions 1–23

Update Pliant and open the old file normally. The importer validates
its full voxel payload and metadata. A regular save writes v24. Library file
import validates and verifies the conversion before creating an independent
Library entry. Existing legacy Library projects remain readable. The first
save from a legacy record creates a v24 record and retains the original.
Duplicating or downloading a legacy record verifies the conversion first.
Recovery retains the existing transactional checkpoint format and checksum.
Restoring a valid recovery checkpoint preserves its project identity and
starts fresh Undo history.

For a verified, identity-preserving conversion on disk, run from the
repository with dependencies installed.

```sh
node scripts/migrate-project.mjs original.form converted.form
```

The command validates the source, creates and verifies an independent
`original.form.bak`, encodes v24, reopens the result, and compares all editable
state including exact Float32 samples. It publishes the output only after
those checks and a read-back of the staged bytes. Supply a new output path.
The original and any existing destination are preserved. The source and
destination filesystems must support hard links for atomic publication.
Versions 1–2 had no project ID, so the conversion assigns one and retains it
on subsequent saves. A project beyond v24 resource admission remains
available to the legacy reader, and conversion reports the refusal.
