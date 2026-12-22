# AWS lab: container CI/CD with blue/green deploys

Runs a second copy of domain-finder the "exam" way, next to the real one:

```
git push ─▶ CodePipeline ─▶ CodeBuild ─▶ ECR ─▶ CodeDeploy ─▶ ECS on Fargate, behind a load balancer
                            (tests, image)      (10%, wait 5 min, 100%)    └─ CloudWatch alarms roll it back
```

The real site, domains.sundbergsolutions.se, stays on the EC2 box and is not touched. The lab is at
**domains-lab.sundbergsolutions.se**, in demo mode, so it needs no OpenAI key.

## What it costs

| | When | Before VAT |
| --- | --- | --- |
| `base.yaml`: budget, registry, roles, certificate, build, pipeline | always up | about $0.10 a month |
| `runtime.yaml`: load balancer, 3 public IPv4 addresses, Fargate task, alarms | `up` to `down` | about $0.053 an hour |

An hour is about $0.07 with 25% VAT, a forgotten month about $49. **End every session with
`lab.sh down`.** The budget emails at $5 and $10, but billing data can lag by a day, and it doesn't
count the IPv4 addresses (they're billed together with the box's).

## Session 1: set up the base

The templates create IAM roles, so run everything in **CloudShell**, signed in as an administrator,
in region **eu-west-1**. The pipeline reads this branch from GitHub, so it has to be pushed first.

```sh
git clone -b aws-lab https://github.com/theted/domain-finder.git && cd domain-finder
aws/lab.sh base you@example.com
```

It takes a few minutes, mostly waiting for the certificate. The pipeline then starts by itself. Look
at each of these in the console before going on:

- **CodePipeline**: Source and Build run. The arrow into Deploy is disabled, because there is nothing
  to deploy to yet.
- **CodeBuild**: open the build log and find the tests and the `docker push`.
- **ECR**: the image, its tag (commit plus build number) and the vulnerability scan.
- **IAM**: four roles, one per service. Read `PipelineRole`, and work out why `iam:PassRole` names a
  single role.

## Session 2: a healthy blue/green deploy

```sh
aws/lab.sh up        # about 5 minutes
aws/lab.sh traffic   # in a second CloudShell tab; leave it running
```

`up` also opens the arrow into Deploy, so the waiting build deploys straight away. That is your first
blue/green deploy. In **CodeDeploy**, open the deployment and follow the traffic: 10% to the new
version, five minutes' wait, then 100%. The old task stays another five minutes in case you want to
roll back.

That first build has the same tag as the running version, so `traffic` can't show the split. Once it
has finished, push any commit to `aws-lab` and watch `versions:` go from one tag to two, about 18 to
2, and back to one. While it waits, https://domains-lab.sundbergsolutions.se:8443 shows only the new
version: that is the test listener.

## Session 3: break it

**A bug the tests catch.** Change `ok: true` to `ok: false` in `server/app.ts` and push. Build goes
red, and no image is pushed. Revert it.

**A bug the tests can't see.** Bad configuration passes every test. In `aws/taskdef.json`, add this
line under `"essential": true,`:

```json
"command": ["node", "-e", "require('http').createServer((q,s)=>{s.statusCode=q.url.startsWith('/api/health')?200:500;s.end('{\"model\":\"broken\"}')}).listen(5000)"],
```

It passes its health check and fails every page. Start `lab.sh traffic`, then push. About one page in
ten returns 500, an alarm goes red within a few minutes, and CodeDeploy sends everyone back to the
old version. Revert the line afterwards.

Then try the same again **without** `traffic` running: nobody meets the error, no alarm fires, and the
broken version goes live. A canary is only as good as the traffic and the alarms watching it.

## After every session

```sh
aws/lab.sh down
aws/lab.sh status    # only the base stack should be left
```

`down` refuses while a deployment is running and tells you what to do. Commits pushed while the
runtime is down are still built, and the newest one deploys at the next `up`.

## Exam questions to answer along the way

- Why does the task have a public address, and what would a private subnet need instead? What would
  each option cost?
- Execution role or task role: which one pulls the image? Why is there no task role here?
- What does a canary give you that all-at-once and linear don't? When would you pick each?
- Why are the image tags immutable?
- During the canary, a visitor may get the new page from one version and ask the other for its
  scripts. How would you prevent that?

**Next lab:** ECS can now do blue/green, canary and linear by itself, and AWS recommends that for new
projects. Rebuild `runtime.yaml` that way and compare how much of it disappears.

## Good to know

- Don't edit `runtime.yaml` and update the running stack. After the first deploy CodeDeploy decides
  where the listeners point, and an update could point them at an empty group. Go `down`, then `up`.
- `taskdef.json` and the `TaskDefinition` in `runtime.yaml` describe the same task. Change both.
- A new deployment fails at once if an alarm is still red from the last one. Give it a few minutes.
- `/api/health` shows the image tag as `model`. That is the lab setting `OPENAI_MODEL`, which demo
  mode never uses.
- The lab lives on its own branch. Merging to master would deploy to the EC2 box as usual.

## Removing it for good

```sh
aws/lab.sh down
aws s3 rm --recursive "s3://$(aws cloudformation describe-stacks --stack-name domain-finder-lab-base \
  --query "Stacks[0].Outputs[?OutputKey=='ArtifactBucketName'].OutputValue" --output text)"
aws cloudformation delete-stack --stack-name domain-finder-lab-base
```
