#!/usr/bin/env bash
#
# End-to-end smoke test: scaffold a project with the locally built CLI, add every
# component template into it, install, run `ig doctor`, and build.
#
#   scripts/smoke-test.sh --help
#
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CLI_LIB="$ROOT/packages/cli/lib/cli.js"

FRAMEWORKS="angular,react,webcomponents"
PROJECT=""
TEMPLATES=""
ALL_PROJECTS=0
WIZARD=""
ISOLATE=0
SKIP_BUILD=0
REGISTRY=0
KEEP=0
JOBS=1
OUT="$ROOT/output/smoke"

usage() {
	cat <<'EOF'
Usage: scripts/smoke-test.sh [options]

  -f, --frameworks LIST   comma separated (default: angular,react,webcomponents)
                          jquery and blazor are opt-in, see NOTES
  -p, --project ID        project template to scaffold (default: the framework's own default)
      --all-projects      scaffold+build every project template, skip component adds
      --wizard COVERAGE   create projects through the interactive wizard (ig new without a name)
                          instead, one per answer combination, skip component adds; COVERAGE is
                          each (every answer at least once), pairs (every pair of answers) or all
      --templates LIST    only these component template ids (fast path)
      --isolate           one project per component template (slow, for bisecting)
      --registry          also add a template from a fixture registry served over HTTPS on this
                          machine (ig registry add, then ig add @smoke/<item>); without
                          --templates it is the only template added. Needs openssl.
                          With -f custom it creates a Vue project from the fixture's project
                          template (ig new --template @smoke/vue-starter) and adds a view to it
      --skip-build        scaffold and add only, no install/build
      --keep              keep the output directory even when everything passes
  -o, --out DIR           work directory (default: output/smoke)
  -j, --jobs N            frameworks to run in parallel (default: 1)
  -h, --help              this text

NOTES
  jquery  13 of its templates pull ignite-ui-full from the Infragistics ProGet feed and
          need credentials; it also has no build script, so only scaffold+add+install run.
  blazor  needs the .NET SDK and has no component templates; only scaffold+doctor+dotnet build.
  wizard  scripts/smoke-wizard.mjs answers the prompts over a pipe, so the CLI sees no TTY and
          skips the AI config prompts (defaults apply) and Blazor's "Run the app now";
          spec/acceptance/wizard-spec.ts covers those. The wizard itself runs npm install.

EXAMPLES
  scripts/smoke-test.sh -f angular --templates grid,combo,dock-manager
  scripts/smoke-test.sh
  scripts/smoke-test.sh -f angular --isolate
  scripts/smoke-test.sh --registry
  scripts/smoke-test.sh --registry -f custom
  scripts/smoke-test.sh -f angular,react,webcomponents,jquery,blazor --wizard each
EOF
}

while [ $# -gt 0 ]; do
	case "$1" in
		-f|--frameworks) FRAMEWORKS="$2"; shift 2;;
		-p|--project) PROJECT="$2"; shift 2;;
		--all-projects) ALL_PROJECTS=1; shift;;
		--wizard)
			case "${2:-}" in each|pairs|all) WIZARD="$2";; *) echo "--wizard needs each, pairs or all" >&2; exit 2;; esac
			shift 2;;
		--templates) TEMPLATES="$2"; shift 2;;
		--isolate) ISOLATE=1; shift;;
		--registry) REGISTRY=1; shift;;
		--skip-build) SKIP_BUILD=1; shift;;
		--keep) KEEP=1; shift;;
		-o|--out) OUT="$2"; shift 2;;
		-j|--jobs) JOBS="$2"; shift 2;;
		-h|--help) usage; exit 0;;
		*) echo "Unknown option: $1" >&2; usage >&2; exit 2;;
	esac
done

LOGS="$OUT/logs"
RESULTS="$OUT/results.tsv"
SENTINEL_NAME=".smoke-test-workdir"

die() { echo "$*" >&2; exit 2; }

if [ -n "$WIZARD" ]; then
	[ -n "$PROJECT" ] && die "--wizard picks the project templates itself; drop -p/--project"
	[ -n "$TEMPLATES" ] && die "--wizard adds no component templates; drop --templates"
	[ "$ALL_PROJECTS" -eq 1 ] && die "--wizard and --all-projects cannot be combined"
	[ "$ISOLATE" -eq 1 ] && die "--wizard and --isolate cannot be combined"
fi
if [ "$REGISTRY" -eq 1 ]; then
	[ -n "$WIZARD" ] && die "--registry and --wizard cannot be combined"
	[ "$ALL_PROJECTS" -eq 1 ] && die "--registry and --all-projects cannot be combined"
	[ "$ISOLATE" -eq 1 ] && die "--registry and --isolate cannot be combined"
fi

strip_ansi() { sed $'s/\033\\[[0-9;]*[a-zA-Z]//g'; }

fw_type() {
	case "$1" in
		angular) echo "igx-ts";; react) echo "igr-ts";; webcomponents) echo "igc-ts";;
		jquery) echo "js";; blazor) echo "igb";; custom) echo "vue-ts";;
		*) return 1;;
	esac
}

fw_short() {
	case "$1" in
		angular) echo "ng";; react) echo "rc";; webcomponents) echo "wc";;
		jquery) echo "jq";; blazor) echo "bz";; custom) echo "cu";;
		*) echo "$1";;
	esac
}

record() { printf '%s\t%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$4" "$5" >>"$RESULTS"; }

# The CLI logs errors through Util.error and returns without setting an exit code,
# so a clean exit is not proof of success.
log_has_error() {
	grep -Eqi "doesn't exist|is not valid|not supported|not found|^Error: |Error installing|npm error" "$1"
}

count_src_files() {
	[ -d "$1/src" ] && find "$1/src" -type f | wc -l | tr -d ' ' || echo 0
}

# Runs this checkout's CLI. bin/execute.js is skipped on purpose: it hands off to a
# project-local igniteui-cli when one is installed, and Angular projects get one at `new`.
cli() {
	node -e 'require(process.argv[1]).run(process.argv.slice(2)).catch(e => { console.error("Error: " + (e.message || e)); process.exit(1); })' \
		"$CLI_LIB" "$@"
}

# run_cli <cwd> <logfile> <args...>
run_cli() {
	local cwd="$1" log="$2"; shift 2
	(cd "$cwd" && cli "$@") >"$log" 2>&1
}

list_component_ids() {
	local dir="$1"
	# a row is one tab then the id; wrapped description lines are indented deeper
	(cd "$dir" && cli list 2>/dev/null) | strip_ansi | awk '/^\t[^\t]/ {print $1}'
}

list_project_ids() {
	local fw="$1"
	(cd "$OUT" && cli list 2>/dev/null) | strip_ansi | awk -v fw="($fw)" '
		$0 ~ /^[A-Za-z]/ && index($0, fw) { grab = 1; next }
		/^[A-Za-z]/ { grab = 0 }
		grab && /^\t\t/ { sub(/\.\.+.*$/, "", $1); print $1 }
	'
}

# finish_scaffold <framework> <dirName> <step> <label> <rc> <log> <start> -> 0 ok
# Judges a `new` or `wizard` step, records it, and turns off analytics in the new project.
finish_scaffold() {
	local fw="$1" dir="$2" step="$3" label="$4" rc="$5" log="$6" start="$7"
	local created=0
	if [ "$fw" = "blazor" ]; then
		# dotnet new writes no ignite-ui-cli.json; the .csproj sits at the root or in <dir>/<dir>/
		[ -d "$OUT/$dir" ] && [ -n "$(find "$OUT/$dir" -maxdepth 2 -name '*.csproj' -print -quit)" ] && created=1
	else
		[ -f "$OUT/$dir/ignite-ui-cli.json" ] && created=1
	fi
	if [ "$rc" -ne 0 ] || log_has_error "$log" || [ "$created" -ne 1 ]; then
		record "$fw" "$step" "$label" "FAIL" "$((SECONDS - start))"
		echo "  ✗ $step $dir  (see $log)"
		return 1
	fi
	record "$fw" "$step" "$label" "PASS" "$((SECONDS - start))"
	echo "  ✓ $step $dir"
	[ "$fw" = "blazor" ] && return 0

	# project scoped, so the user's global config is left alone
	run_cli "$OUT/$dir" "$LOGS/$dir-config.log" config set disableAnalytics true
	return 0
}

# scaffold <framework> <projectTemplate|""> <dirName> -> 0 ok
scaffold() {
	local fw="$1" proj="$2" dir="$3"
	local type log start
	type="$(fw_type "$fw")"
	log="$LOGS/$dir-new.log"
	rm -rf "$OUT/$dir"
	start=$SECONDS

	local args=(new "$dir" -f "$fw" -t "$type" --skip-install --skip-git --agents none --assistants none)
	[ -n "$proj" ] && args+=(--template "$proj")

	run_cli "$OUT" "$log" "${args[@]}"
	finish_scaffold "$fw" "$dir" "new" "${proj:-default}" $? "$log" "$start"
}

# wizard_scaffold <framework> <scenarioId> <dirName> -> 0 ok
# Creates the project through the interactive wizard (scripts/smoke-wizard.mjs drives the prompts).
wizard_scaffold() {
	local fw="$1" id="$2" dir="$3"
	local log start
	log="$LOGS/$dir-wizard.log"
	rm -rf "$OUT/$dir"
	start=$SECONDS

	node "$ROOT/scripts/smoke-wizard.mjs" run "$fw" "$id" "$OUT" "$dir" >"$log" 2>&1
	finish_scaffold "$fw" "$dir" "wizard" "$id" $? "$log" "$start"
}

# add_template <framework> <dirName> <templateId> -> 0 ok
add_template() {
	local fw="$1" dir="$2" id="$3"
	local log start before after rc
	log="$LOGS/$dir-add-$id.log"
	before="$(count_src_files "$OUT/$dir")"
	start=$SECONDS

	run_cli "$OUT/$dir" "$log" add "$id" "$id"
	rc=$?
	after="$(count_src_files "$OUT/$dir")"

	if [ $rc -ne 0 ] || log_has_error "$log" || [ "$after" -le "$before" ]; then
		record "$fw" "add" "$id" "FAIL" "$((SECONDS - start))"
		echo "  ✗ add $id  (see $log)"
		return 1
	fi
	record "$fw" "add" "$id" "PASS" "$((SECONDS - start))"
	echo "  ✓ add $id"
	return 0
}

# start_registry -> 0 ok
# Serves the fixture registry (scripts/smoke-registry.mjs) over HTTPS with a certificate made for this run.
# The CLI is told to trust it through NODE_EXTRA_CA_CERTS; it has no switch for plain HTTP.
start_registry() {
	local dir="$OUT/registry" waited=0
	mkdir -p "$dir"
	cat >"$dir/openssl.cnf" <<'EOF'
[req]
distinguished_name = subject
x509_extensions = extensions
prompt = no
[subject]
CN = 127.0.0.1
[extensions]
subjectAltName = IP:127.0.0.1
basicConstraints = critical, CA:TRUE
EOF
	openssl req -x509 -newkey rsa:2048 -nodes -days 2 -config "$dir/openssl.cnf" \
		-keyout "$dir/smoke.private" -out "$dir/smoke.crt" >"$LOGS/registry-certificate.log" 2>&1 || return 1

	node "$ROOT/scripts/smoke-registry.mjs" "$dir/smoke.crt" "$dir/smoke.private" "$dir/port" >"$LOGS/registry-server.log" 2>&1 &
	REGISTRY_PID=$!
	trap 'kill "$REGISTRY_PID" 2>/dev/null' EXIT
	while [ ! -s "$dir/port" ]; do
		[ "$waited" -ge 50 ] && return 1
		kill -0 "$REGISTRY_PID" 2>/dev/null || return 1
		sleep 0.2
		waited=$((waited + 1))
	done
	REGISTRY_URL="https://127.0.0.1:$(cat "$dir/port")/r/{name}.json"
	export NODE_EXTRA_CA_CERTS="$dir/smoke.crt"
}

# add_registry_template <framework> <dirName> -> 0 ok
add_registry_template() {
	local fw="$1" dir="$2"
	local id log start before after rc
	id="@smoke/$(fw_short "$fw")-view"
	log="$LOGS/$dir-add-registry.log"
	before="$(count_src_files "$OUT/$dir")"
	start=$SECONDS

	run_cli "$OUT/$dir" "$LOGS/$dir-registry-config.log" registry add @smoke "$REGISTRY_URL" \
		&& run_cli "$OUT/$dir" "$log" add "$id" registry-view --yes
	rc=$?
	after="$(count_src_files "$OUT/$dir")"

	if [ $rc -ne 0 ] || log_has_error "$log" || [ "$after" -le "$before" ] || [ ! -f "$OUT/$dir/.env.example" ]; then
		record "$fw" "registry" "$id" "FAIL" "$((SECONDS - start))"
		echo "  ✗ add $id  (see $log)"
		return 1
	fi
	record "$fw" "registry" "$id" "PASS" "$((SECONDS - start))"
	echo "  ✓ add $id"
	return 0
}

# registry_project <dirName> -> 0 ok
# Creates a project of a framework the CLI has no templates for from the fixture's project template, adds
# the fixture's view to it and checks what the CLI wrote. `ig new` reads the global configuration only,
# so the CLI runs with a home folder made for the run and the user's own configuration is not touched.
registry_project() {
	local dir="$1" home="$OUT/home" log="$LOGS/$1-new.log" start=$SECONDS rc
	rm -rf "$OUT/$dir" "$home"
	mkdir -p "$home"

	(
		export HOME="$home" USERPROFILE="$home"
		run_cli "$OUT" "$LOGS/$dir-registry-config.log" config set disableAnalytics true --global \
			&& run_cli "$OUT" "$LOGS/$dir-registry-config.log" registry add @smoke "$REGISTRY_URL" --global \
			&& run_cli "$OUT" "$log" new "$dir" --template @smoke/vue-starter --yes --skip-install --skip-git
	)
	finish_scaffold custom "$dir" "new" "@smoke/vue-starter" $? "$log" "$start" || return 1

	# the registry comes from the project's own config by now: ig new wrote it there
	log="$LOGS/$dir-add-registry.log"
	start=$SECONDS
	(export HOME="$home" USERPROFILE="$home"; run_cli "$OUT/$dir" "$log" add @smoke/vue-view registry-view --yes)
	rc=$?
	if [ $rc -ne 0 ] || log_has_error "$log" || [ ! -f "$OUT/$dir/src/views/registry-view.vue" ] \
		|| [ ! -f "$OUT/$dir/.env.example" ] || [ ! -f "$OUT/$dir/.gitignore" ] \
		|| ! grep -q "\"name\": \"$dir\"" "$OUT/$dir/package.json"; then
		record custom "registry" "@smoke/vue-view" "FAIL" "$((SECONDS - start))"
		echo "  ✗ add @smoke/vue-view  (see $log)"
		return 1
	fi
	record custom "registry" "@smoke/vue-view" "PASS" "$((SECONDS - start))"
	echo "  ✓ add @smoke/vue-view"
	return 0
}

# install_and_build <framework> <dirName> -> 0 ok
# a freshly scaffolded and installed project must have no failing checks; warnings are fine
run_doctor() {
	local fw="$1" dir="$2" cwd="$OUT/$2"
	local start=$SECONDS
	# Blazor Server hosting has no root .sln/.slnx for doctor to detect the project from
	if [ "$fw" = "blazor" ] && [ -z "$(find "$cwd" -maxdepth 1 \( -name '*.sln' -o -name '*.slnx' \) -print -quit)" ]; then
		cwd="$cwd/$dir"
	fi
	if run_cli "$cwd" "$LOGS/$dir-doctor.log" doctor --offline; then
		record "$fw" "doctor" "$dir" "PASS" "$((SECONDS - start))"
		echo "  ✓ ig doctor"
		return 0
	fi
	record "$fw" "doctor" "$dir" "FAIL" "$((SECONDS - start))"
	echo "  ✗ ig doctor  (see $LOGS/$dir-doctor.log)"
	return 1
}

install_and_build() {
	local fw="$1" dir="$2"
	local start rc doctor_failed=0

	if [ "$SKIP_BUILD" -eq 1 ]; then
		record "$fw" "build" "$dir" "SKIP" "0"
		return 0
	fi

	if [ "$fw" = "blazor" ]; then
		run_doctor "$fw" "$dir" || doctor_failed=1
		start=$SECONDS
		# Server hosting has no root .sln/.slnx; the .csproj sits in <dir>/<dir>/
		(cd "$OUT/$dir" && if [ -n "$(find . -maxdepth 1 \( -name '*.sln' -o -name '*.slnx' \) -print -quit)" ]; then
			dotnet build; else dotnet build "$dir"; fi) \
			>"$LOGS/$dir-build.log" 2>&1
		rc=$?
		[ $rc -eq 0 ] && record "$fw" "build" "$dir" "PASS" "$((SECONDS - start))" \
			|| record "$fw" "build" "$dir" "FAIL" "$((SECONDS - start))"
		[ $rc -ne 0 ] && return $rc
		return $doctor_failed
	fi

	start=$SECONDS
	(cd "$OUT/$dir" && npm install --no-audit --no-fund) >"$LOGS/$dir-install.log" 2>&1
	rc=$?
	if [ $rc -ne 0 ]; then
		record "$fw" "install" "$dir" "FAIL" "$((SECONDS - start))"
		echo "  ✗ npm install  (see $LOGS/$dir-install.log)"
		return 1
	fi
	record "$fw" "install" "$dir" "PASS" "$((SECONDS - start))"
	echo "  ✓ npm install"

	run_doctor "$fw" "$dir" || doctor_failed=1

	if ! (cd "$OUT/$dir" && node -e "process.exit(require('./package.json').scripts.build ? 0 : 1)") 2>/dev/null; then
		record "$fw" "build" "$dir" "SKIP" "0"
		echo "  - build (no build script)"
		return $doctor_failed
	fi

	start=$SECONDS
	(cd "$OUT/$dir" && npm run build) >"$LOGS/$dir-build.log" 2>&1
	rc=$?
	if [ $rc -ne 0 ]; then
		record "$fw" "build" "$dir" "FAIL" "$((SECONDS - start))"
		echo "  ✗ npm run build  (see $LOGS/$dir-build.log)"
		return 1
	fi
	record "$fw" "build" "$dir" "PASS" "$((SECONDS - start))"
	echo "  ✓ npm run build"
	return $doctor_failed
}

run_framework() {
	local fw="$1"
	local short type failed=0 dir ids id proj
	type="$(fw_type "$fw")" || { echo "Unknown framework: $fw" >&2; return 1; }
	short="$(fw_short "$fw")"

	echo ""
	echo "=== $fw ($type) ==="

	if [ "$fw" = "custom" ]; then
		dir="$short-default"
		registry_project "$dir" || return 1
		install_and_build "$fw" "$dir" || return 1
		return 0
	fi

	if [ -n "$WIZARD" ]; then
		if ! ids="$(node "$ROOT/scripts/smoke-wizard.mjs" list "$fw" "$WIZARD")" || [ -z "$ids" ]; then
			echo "  ✗ no wizard scenarios listed for $fw" >&2
			record "$fw" "wizard" "list" "FAIL" 0
			return 1
		fi
		for id in $ids; do
			dir="$short-w-$id"
			wizard_scaffold "$fw" "$id" "$dir" || { failed=1; continue; }
			install_and_build "$fw" "$dir" || failed=1
		done
		return $failed
	fi

	if [ "$ALL_PROJECTS" -eq 1 ]; then
		for proj in $(list_project_ids "$fw"); do
			dir="$short-$proj"
			scaffold "$fw" "$proj" "$dir" || { failed=1; continue; }
			install_and_build "$fw" "$dir" || failed=1
		done
		return $failed
	fi

	if [ "$fw" = "blazor" ]; then
		dir="$short-${PROJECT:-default}"
		scaffold "$fw" "$PROJECT" "$dir" || return 1
		install_and_build "$fw" "$dir" || return 1
		return 0
	fi

	if [ "$ISOLATE" -eq 1 ]; then
		dir="$short-probe"
		scaffold "$fw" "$PROJECT" "$dir" || return 1
		if [ -n "$TEMPLATES" ]; then ids="${TEMPLATES//,/ }"; else ids="$(list_component_ids "$OUT/$dir")"; fi
		rm -rf "$OUT/$dir"
		for id in $ids; do
			dir="$short-$id"
			scaffold "$fw" "$PROJECT" "$dir" || { failed=1; continue; }
			add_template "$fw" "$dir" "$id" || { failed=1; continue; }
			install_and_build "$fw" "$dir" || failed=1
		done
		return $failed
	fi

	dir="$short-${PROJECT:-default}"
	scaffold "$fw" "$PROJECT" "$dir" || return 1

	if [ -n "$TEMPLATES" ]; then ids="${TEMPLATES//,/ }"
	elif [ "$REGISTRY" -eq 1 ]; then ids=""
	else ids="$(list_component_ids "$OUT/$dir")"; fi
	if [ -z "$ids" ] && [ "$REGISTRY" -eq 0 ]; then
		echo "  ! no component templates found for $fw"
	fi
	for id in $ids; do
		add_template "$fw" "$dir" "$id" || failed=1
	done
	if [ "$REGISTRY" -eq 1 ]; then
		add_registry_template "$fw" "$dir" || failed=1
	fi

	install_and_build "$fw" "$dir" || failed=1
	return $failed
}

# --- preflight ---------------------------------------------------------------

if [ ! -f "$CLI_LIB" ]; then
	echo "CLI is not built. Run 'npm run build' in $ROOT first." >&2
	exit 1
fi
if [ -n "$WIZARD" ] && [ ! -f "$ROOT/spec/helpers/wizard-matrix.js" ]; then
	echo "spec/helpers/wizard-matrix.js is missing. Run 'npm run build' in $ROOT first." >&2
	exit 1
fi
for bin in node npm; do
	command -v "$bin" >/dev/null || { echo "$bin not found on PATH" >&2; exit 1; }
done
if [ "$REGISTRY" -eq 1 ]; then
	command -v openssl >/dev/null || { echo "--registry needs openssl on PATH" >&2; exit 1; }
	for fw in ${FRAMEWORKS//,/ }; do
		case "$fw" in angular|react|webcomponents|custom) ;; *) die "--registry supports angular, react, webcomponents and custom, not $fw";; esac
	done
elif [[ ",$FRAMEWORKS," == *",custom,"* ]]; then
	die "custom is a project from the fixture registry; pass --registry"
fi
if [[ ",$FRAMEWORKS," == *",blazor,"* ]] && ! command -v dotnet >/dev/null; then
	echo "blazor requested but the .NET SDK is not on PATH" >&2
	exit 1
fi

# The work directory gets wiped below, so refuse anything that is not plainly ours.
[ -n "$OUT" ] || die "--out must not be empty"
mkdir -p "$(dirname "$OUT")" 2>/dev/null || true
[ -d "$(dirname "$OUT")" ] || die "parent of --out does not exist: $(dirname "$OUT")"
OUT="$(cd "$(dirname "$OUT")" && pwd)/$(basename "$OUT")"
OUT="$(printf '%s' "$OUT" | sed 's://*:/:g; s:\(.\)/$:\1:')"
LOGS="$OUT/logs"
RESULTS="$OUT/results.tsv"
SENTINEL="$OUT/$SENTINEL_NAME"

[ "$OUT" = "/" ] && die "--out must not be the filesystem root"
[ "$OUT" = "${HOME:-}" ] && die "--out must not be your home directory"
case "$ROOT/" in
	"$OUT"/*) die "--out must not be the repository or a directory containing it: $OUT";;
esac

if [ -e "$OUT" ]; then
	[ -d "$OUT" ] || die "--out exists and is not a directory: $OUT"
	# ours if sentinelled, or if it still carries the layout of an earlier run
	if [ ! -f "$SENTINEL" ] && [ ! -f "$OUT/results.tsv" ] && [ -n "$(ls -A "$OUT" 2>/dev/null)" ]; then
		die "$OUT is not empty and was not created by this script. Refusing to delete it.
Pass --out to point somewhere else, or remove that directory yourself."
	fi
	rm -rf "$OUT"
fi

mkdir -p "$LOGS"
: >"$SENTINEL"
printf 'framework\tstep\ttemplate\tstatus\tseconds\n' >"$RESULTS"

echo "CLI:  $CLI_LIB"
echo "Out:  $OUT"

# --- run ---------------------------------------------------------------------

if [ "$REGISTRY" -eq 1 ]; then
	if ! start_registry; then
		echo "The fixture registry did not start (see $LOGS/registry-certificate.log and $LOGS/registry-server.log)" >&2
		exit 1
	fi
	echo "Registry: $REGISTRY_URL"
fi

FW_LIST="${FRAMEWORKS//,/ }"
EXIT=0

if [ "$JOBS" -gt 1 ]; then
	pids=()
	running=0
	for fw in $FW_LIST; do
		run_framework "$fw" & pids+=($!)
		running=$((running + 1))
		if [ "$running" -ge "$JOBS" ]; then wait -n 2>/dev/null || true; running=$((running - 1)); fi
	done
	for pid in "${pids[@]}"; do wait "$pid" || EXIT=1; done
else
	for fw in $FW_LIST; do
		run_framework "$fw" || EXIT=1
	done
fi

# --- report ------------------------------------------------------------------

echo ""
echo "=== summary ==="
awk -F'\t' 'NR > 1 { total[$4]++ } END { for (s in total) printf "%-6s %d\n", s, total[s] }' "$RESULTS"
echo ""
awk -F'\t' 'NR > 1 && $4 == "FAIL" { printf "FAIL  %-14s %-8s %s\n", $1, $2, $3 }' "$RESULTS"
echo ""
echo "Results: $RESULTS"
echo "Logs:    $LOGS"

if [ "$EXIT" -eq 0 ] && [ "$KEEP" -eq 0 ]; then
	echo "Cleaning generated projects (pass --keep to retain them)"
	[ -f "$SENTINEL" ] || die "sentinel missing, refusing to clean $OUT"
	find "$OUT" -mindepth 1 -maxdepth 1 -type d ! -name logs -exec rm -rf {} +
fi

exit "$EXIT"
