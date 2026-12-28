# Knowledge

Until launch, skip backward compatibility work for older app builds, APIs, and saved data formats. Test materials can be reimported. Get approval before deleting or overwriting live data.

[Product documentation](docs/README.md) · [Backend setup](apps/api/README.md#development) · [iOS setup](apps/ios/README.md#build-and-review)

The npm workspaces use Node.js 24. The root build and typecheck scripts cover the backend and shared contracts. [Web](apps/web/package.json) has its own scripts.

With Docker running, `npm run dev:up` starts the local services. The **Knowledge Local** scheme connects the iOS Simulator to them. **Knowledge** uses the regular server.
