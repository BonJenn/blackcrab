"""Assemble an independent XCTest UI driver for the signed, unmodified desktop app."""
import datetime
import http.client
import time
import hashlib
import json
import os
import plistlib
import re
import subprocess
import sys
from pathlib import Path

EXPECTED = "7d9110b423a55b0644cdee975395db3055fed917"
HOST = "7b64f483c5d159a20aa7f26fd8465fcf1d75d58b6159b46e2be4ecd365373e8d"
OLD_REV = "5599af565df3b25fc3d2b259c45305fa4a1e6f63"
OLD_ARCHIVE = "76ee50d3e0f5f60d25ee90e8e2f7a0aa62dcf30aa9f0173a66a382cf3c15cfb8"
OLD_DESKTOP = "becccedf60e5d155229844ad7967eac4c640f570bffa66d0ee08fba6227070ef"
NEW_DESKTOP = "75c4a81b9f10c7fceac135d3a4e5c6486b07bc7ec6f381a7a039da9ea897df75"
OLD_DESKTOP_ARCHIVE = "25115fbd5a3380fc3976c29242cd231290bb49b44c71dbb29be2c229b5400e68"
# This test covers an inactive signed app replacement only.
CHECKS = ["previousProjectAndSetting","previousExitedWithHost","signedBundlesExchanged",
          "replacementConnected","settingRetained","sameHostObserved","ownedServiceRemoved"]
PHASES = ["before-quit","without-ui","after-swap","opening","connected"]
RUNNER = Path("/Users/runner")
OWNER = RUNNER/"Library/Application Support/com.bonjenn.blackcrab/managed-host/v1"

def require(condition, description):
    if not condition:
        raise SystemExit(description)

def verify_renderer(archive):
    # Check the actual signed renderer chunks, excluding source maps and test files.
    # No microphone session, provider request or speech output is started.
    import tarfile
    pending = {b"Set up voice input", b"Start voice input", b"Read new replies aloud in this thread",
               b"Read this reply aloud", b"Spoken replies", b"No active subagents",
               b"crab-scuttle", b"crab-ponder"}
    with tarfile.open(archive, "r|gz") as bundle:
        for member in bundle:
            if not (member.isfile() and member.name.startswith("Blackcrab.app/Contents/Resources/app/apps/server/dist/client/assets/")
                    and member.name.endswith((".js", ".css"))):
                continue
            with bundle.extractfile(member) as chunk:
                contents = chunk.read()
            pending = {label for label in pending if label not in contents}
            if not pending:
                break
    require(not pending, "Missing signed renderer markers: " + ", ".join(sorted(label.decode() for label in pending)))
    print("Verified packaged voice controls, spoken replies, subagents and crab animation styles.")

def project(root):
    # No runtime package or test hook is installed into the product.
    objects = {}
    def entry(isa, **attrs):
        key = f"{len(objects)+1:024X}"
        objects[key] = dict(isa=isa, **attrs)
        return key
    def settings(**values):
        config = entry("XCBuildConfiguration", name="Debug", buildSettings=values)
        return entry("XCConfigurationList", buildConfigurations=[config],
                     defaultConfigurationIsVisible=0, defaultConfigurationName="Debug")
    def file(name, kind="sourcecode.swift", tree="<group>"):
        return entry("PBXFileReference", path=name, lastKnownFileType=kind, sourceTree=tree)
    def sources(*names):
        files = [entry("PBXBuildFile",fileRef=x) for x in names]
        return entry("PBXSourcesBuildPhase", files=files, buildActionMask=2147483647, runOnlyForDeploymentPostprocessing=0)
    def group(children, **kwargs):
        return entry("PBXGroup", sourceTree="<group>", children=children, **kwargs)
    def target(name, kind, sourcesID, product, deps, **overrides):
        prefs = settings(PRODUCT_BUNDLE_IDENTIFIER="dev.blackcrab.releasecheck."+name.lower(),
                         PRODUCT_NAME="$(TARGET_NAME)", GENERATE_INFOPLIST_FILE="YES",
                         ENABLE_APP_SANDBOX="NO", CODE_SIGN_IDENTITY="-", **overrides)
        return entry("PBXNativeTarget", name=name, productName=name, productType="com.apple.product-type."+kind,
                     buildConfigurationList=prefs, productReference=product, buildPhases=[sourcesID],
                     buildRules=[], dependencies=deps)
    project = entry("PBXProject")
    app = file("Anchor.app","wrapper.application","BUILT_PRODUCTS_DIR")
    test = file("Smoke.xctest","wrapper.cfbundle","BUILT_PRODUCTS_DIR")
    anchor = file("main.swift")
    source = file("Lifecycle.swift")
    config = file("Config.swift")
    products = group([app,test], name="Products")
    files = group([anchor,source,config,products])
    (root/"main.swift").write_text('import AppKit\nNSApplication.shared.run()\n')
    appID = target("Anchor","application",sources(anchor),app,[])
    proxy = entry("PBXContainerItemProxy",containerPortal=project,proxyType=1,remoteGlobalIDString=appID,remoteInfo="Anchor")
    dep = entry("PBXTargetDependency",target=appID,targetProxy=proxy)
    # The local test target needs its own writable temporary evidence directory
    # and must inspect this disposable login's real launchd session.
    # This setting belongs only to our ad hoc test target, never the product.
    (root/"Driver.entitlements").write_bytes(plistlib.dumps({"com.apple.security.app-sandbox":False}))
    testID = target("Smoke","bundle.ui-testing",sources(source,config),test,[dep],TEST_TARGET_NAME="Anchor",
                    CODE_SIGN_ENTITLEMENTS="Driver.entitlements",
                    LD_RUNPATH_SEARCH_PATHS=["$(inherited)","@executable_path/../Frameworks","@loader_path/../Frameworks"])
    defaults = settings(SDKROOT="macosx",MACOSX_DEPLOYMENT_TARGET="14.0",SWIFT_VERSION="5.0",
                        SWIFT_OPTIMIZATION_LEVEL="-Onone",CLANG_ENABLE_MODULES="YES",SWIFT_STRICT_CONCURRENCY="minimal",
                        CODE_SIGN_IDENTITY="-",CODE_SIGN_STYLE="Manual",ONLY_ACTIVE_ARCH="YES")
    objects[project].update(buildConfigurationList=defaults,mainGroup=files,productRefGroup=products,projectDirPath="",
                            projectRoot="",compatibilityVersion="Xcode 14.0",developmentRegion="en",knownRegions=["en","Base"],
                            targets=[appID,testID],attributes={"TargetAttributes":{testID:{"TestTargetID":appID}}})
    directory = root/"Smoke.xcodeproj"
    schemes = directory/"xcshareddata"/"xcschemes"
    schemes.mkdir(parents=True)
    (directory/"project.pbxproj").write_bytes(plistlib.dumps({
        "archiveVersion":"1","objectVersion":"56","classes":{},"objects":objects,"rootObject":project
    }))
    ref = f'<BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="{testID}" BuildableName="Smoke.xctest" BlueprintName="Smoke" ReferencedContainer="container:Smoke.xcodeproj"/>'
    (schemes/"Smoke.xcscheme").write_text(f"""<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion="1630" version="1.7">
 <BuildAction parallelizeBuildables="YES" buildImplicitDependencies="YES">
  <BuildActionEntries><BuildActionEntry buildForTesting="YES" buildForRunning="NO" buildForProfiling="NO" buildForArchiving="NO" buildForAnalyzing="NO">{ref}</BuildActionEntry></BuildActionEntries>
 </BuildAction>
 <TestAction buildConfiguration="Debug" selectedDebuggerIdentifier="" selectedLauncherIdentifier="Xcode.IDEFoundation.Launcher.PosixSpawn" shouldUseLaunchSchemeArgsEnv="NO">
  <Testables><TestableReference skipped="NO" parallelizable="NO">{ref}</TestableReference></Testables>
 </TestAction>
</Scheme>
""")

def digest(path):
    h=hashlib.sha256()
    with path.open("rb") as stream:
        for buf in iter(lambda:stream.read(1024*1024),b""):
            h.update(buf)
    return h.hexdigest()

def inspect(app, source, sha, expected, revision, version):
    require(digest(source.parent/"Blackcrab_aarch64.app.tar.gz")==sha, "Wrong updater SHA-256")
    manifests={}
    archives={}
    for role in ["host","desktop"]:
        tar=app/"Contents/Resources"/f"managed-{role}-payload.tar.gz"
        require(tar.is_file() and not tar.is_symlink(), "Missing packaged payload")
        archives[role]=digest(tar)
        data=subprocess.check_output(["/usr/bin/tar","-xOzf",str(tar),"blackcrab-managed-"+role+".json"],timeout=240)
        manifests[role]=hashlib.sha256(data).hexdigest()
        require(isinstance(json.loads(data),dict), "Invalid payload")
    require(manifests=={"host":HOST,"desktop":expected}, "Unexpected payload manifest")
    workspace=RUNNER/"Library/Application Support/com.bonjenn.blackcrab/managed-payloads-v1"/(
        "desktop-"+manifests["desktop"]+"-"+archives["desktop"])/"Blackcrab.app"
    return dict(sourceRevision=revision,tag="v"+version,updaterSha256=sha,manifests=manifests,archives=archives),str(workspace)

def prepare(work, proof, app, staged, source):
    e=os.environ
    require(e["BLACKCRAB_SOURCE_REVISION"]==EXPECTED and e["RUNNER_ENVIRONMENT"]=="github-hosted"
            and e["GITHUB_REPOSITORY"]=="BonJenn/blackcrab" and app==RUNNER/"Applications/Blackcrab.app"
            and staged.parent.parent==app.parent and staged.parent.name.startswith(".upgrade-0412.")
            and Path.home()==RUNNER and e["BLACKCRAB_DESKTOP_MANIFEST_SHA256"]==NEW_DESKTOP,
            "Unhandled distribution source")
    old,previous=inspect(app, Path(e["BLACKCRAB_PREVIOUS_APP"]),OLD_ARCHIVE,OLD_DESKTOP,OLD_REV,"0.4.11")
    new,current=inspect(staged,source,e["BLACKCRAB_UPDATER_SHA256"],NEW_DESKTOP,EXPECTED,"0.4.12")
    verify_renderer(staged/"Contents/Resources/managed-desktop-payload.tar.gz")
    require(old["archives"]["desktop"]==OLD_DESKTOP_ARCHIVE,"Previous desktop archive pin")
    (proof/"inputs.json").write_text(json.dumps(dict(previous=old,replacement=new,run=e["GITHUB_RUN_ID"],
        attempt=e["GITHUB_RUN_ATTEMPT"]),indent=2))
    require(re.fullmatch(r"/Users/runner/[a-zA-Z0-9._/-]+",str(proof)),"Unexpected proof path")
    nonce=os.urandom(6).hex()
    folder=RUNNER/("Bay"+nonce[:4])
    folder.mkdir(mode=0o700)
    subprocess.run(["/usr/bin/git","init","--quiet",str(folder)],check=True)
    permit=work/"permit"
    permit.write_text(nonce)
    values={"inputProof":str(proof),"inputPermit":str(permit),"inputNonce":nonce,"inputHost":HOST,
            "inputDesktop":current,"inputManifest":NEW_DESKTOP,"inputPreviousDesktop":previous,
            "inputPreviousManifest":OLD_DESKTOP,"inputStage":str(staged),"inputInterpreter":sys.executable,
            "inputNewArchive":new["archives"]["desktop"],"inputOldArchive":OLD_DESKTOP_ARCHIVE}
    (work/"Config.swift").write_text("".join("let "+k+" = "+json.dumps(v)+"\n" for k,v in values.items()))
    project(work)

def heartbeat(work):
    # Spawned by the test after explicit ownership checks on an empty hosted runner.
    # Never obtain an authorization token, use a proxy or follow redirects.
    require(Path.home()==RUNNER and work==Path(__file__).resolve().parent and
            work.name.startswith("blackcrab-upgrade.") and (work/"heartbeat-stage").read_text()==PHASES[0]
            and (work/"Config.swift").is_file() and not (work/"permit").exists(),"Wrong heartbeat owner")
    environment=(OWNER/"host/userdata/environment-id").read_text().strip()
    require(environment and environment==json.loads((OWNER/"configuration.json").read_text())["environmentId"],
            "Unexpected environment")
    runtime=OWNER/"host/userdata/server-runtime.json"
    raw=json.loads(runtime.read_text())
    port=raw["port"]
    require(raw["version"]==1 and type(port)==int and 0<port<=65535 and
            raw["origin"] in (f"http://127.0.0.1:{port}",f"http://127.0.0.1:{port}/"),"Invalid runtime")
    counts={k:0 for k in PHASES}
    maximum=0
    first=last=time.monotonic()
    previous=-1
    while time.monotonic()-first < 1100:
        start=time.monotonic()
        maximum=max(maximum,start-last)
        last=start
        step=(work/"heartbeat-stage").read_text()
        if step=="finished":break
        require(PHASES.index(step) in (previous,previous+1),"Heartbeat order")
        previous=PHASES.index(step)
        require(maximum<=3.0 and json.loads(runtime.read_text())==raw,"Heartbeat gap or host switch")
        connection=http.client.HTTPConnection("127.0.0.1",port,timeout=1.8)
        try:
            connection.request("GET","/.well-known/t3/environment",headers={"Connection":"close"})
            response=connection.getresponse()
            require(response.status==200,"Descriptor failed")
            data=response.read(1024*1024+1)
            require(len(data)<=1024*1024,"Descriptor too large")
            item=json.loads(data)
            require(item["environmentId"]==environment and item["serverVersion"]=="0.1.7"
                and item["orchestrationProtocolVersion"]==2 and isinstance(item["capabilities"],dict),"Changed server")
        finally:
            connection.close()
        counts[step]+=1
        (work/"sample-pending").write_text(json.dumps(counts))
        (work/"sample-pending").replace(work/"sample-counts")
        time.sleep(max(0,1.0-(time.monotonic()-start)))
    require(step=="finished" and min(counts.values())>=2 and maximum<=3.0,"Incomplete heartbeat")
    (work/"heartbeat-summary.json").write_text(json.dumps(dict(intervalSeconds=1,maximumGapSeconds=round(maximum,4),
        samples=sum(counts.values()),failures=0,phaseSamples=counts,durationSeconds=round(time.monotonic()-first,3))))

def diagnose(work,proof):
    log=(work/"runner.private.log").read_text(errors='replace')
    # Only publish a bounded set of statuses. xcodebuild/xcresult may include AX trees.
    categories={'xcode-build':"BUILD FAILED|Testing cancelled because the build failed|CompileSwift.*failed",
        'compilation':r"\.swift:\d+:\d+: error:",'launch-authorization':"not authorized|not enabled for UI testing|UI Testing is not enabled|not permitted to (control|launch)",
        'accessibility':"Accessibility|AXError",'driver-startup':"Unable to launch|Early unexpected exit|Failed to start test runner",
        'timeout':"timed out|exceeded execution time|timeout expired",
        'signing':"requires a development team|CodeSign.*failed|signing certificate",
        'query':"Failed to get matching|matching snapshot|Failed to synthesize|not hittable|No matches found",
        'driver-crash':"crash|lost connection|unexpectedly exited|Early unexpected exit"}
    statuses=[k for k,v in categories.items() if re.search(v,log,re.I)]
    lines=re.findall(r'Lifecycle\.swift:(\d+)',log)
    hints=re.findall(r"failed during ([a-z0-9-]{1,52}) \(([a-z0-9-]{1,55})\)", log)
    payload={"testHints":hints[:3],"phases":statuses,"source_lines":sorted({int(n) for n in lines})[:20]}
    print("Bounded diagnostic",payload)
    (proof/"diagnosis.json").write_text(json.dumps(payload))

def finish(work,proof):
    inputs=json.loads((proof/"inputs.json").read_text())
    events=[json.loads(x) for x in (proof/"events.ndjson").read_text().splitlines()]
    passed=[x for x in events if x.get("result")=="observed"]
    log=(work/"runner.private.log").read_text(errors="replace")
    require("** TEST SUCCEEDED **" in log and "testSignedUpgrade" in log and
            [x["check"] for x in passed]==CHECKS,"Missing upgrade observations")
    old=inputs["previous"]
    new=inputs["replacement"]
    require(old["sourceRevision"]==OLD_REV and old["updaterSha256"]==OLD_ARCHIVE and
            new["sourceRevision"]==EXPECTED and new["updaterSha256"]==os.environ["BLACKCRAB_UPDATER_SHA256"] and
            old["manifests"]=={"host":HOST,"desktop":OLD_DESKTOP} and new["manifests"]=={"host":HOST,"desktop":NEW_DESKTOP},
            "Stale upgrade inputs")
    summary=json.loads((work/"heartbeat-summary.json").read_text())
    require(summary["failures"]==0 and summary["maximumGapSeconds"]<=3 and
        all(summary["phaseSamples"][key]>=2 for key in PHASES),"Incomplete heartbeat")
    for key in ["configurationSHA256","identitySHA256","catalogSHA256","registrationSHA256","bindingSHA256",
                "epochSHA256","processSHA256","helperSHA256"]:
        require(re.fullmatch("[a-f0-9]{64}",passed[0][key]) and all(x[key]==passed[0][key] for x in passed[:-1]),
                "Changed persistent state or service process")
    require(all(x["providerTurns"]==x["runs"]=="0" and x["timestampFormat"]=="24-hour" for x in passed),
            "Unexpected activity or changed setting")
    captures={}
    for key in ["previous-project","previous-format","replacement-project","replacement-format","removed"]:
        screenshot=proof/(key+".png")
        require(screenshot.stat().st_size>120,"Missing UI control")
        captures[key]=digest(screenshot)
    record=dict(schema=1,state="PASSED",scope="inactive signed app replacement",inputs=inputs,checks=passed,
                heartbeat=summary,captures=captures,proofSha256=digest(proof/"events.ndjson"),
                completedAt=datetime.datetime.now(datetime.timezone.utc).isoformat())
    with (proof/"upgrade-acceptance.json").open("x") as out:json.dump(record,out,indent=2)
if __name__=="__main__":
    if sys.argv[1]=="--finish":finish(Path(sys.argv[2]),Path(sys.argv[3]))
    elif sys.argv[1]=="--diagnose":diagnose(Path(sys.argv[2]),Path(sys.argv[3]))
    elif sys.argv[1]=="--heartbeat":
        try:heartbeat(Path(sys.argv[2]))
        except BaseException:sys.exit(1)
    else:prepare(*map(Path,sys.argv[1:]))
