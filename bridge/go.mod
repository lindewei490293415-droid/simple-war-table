module simple-war-table/bridge

go 1.22.0

toolchain go1.22.3

require (
	github.com/gorilla/websocket v1.5.3
	github.com/lindewei490293415-droid/simple-client v0.0.0
	google.golang.org/grpc v1.67.1
)

require (
	golang.org/x/net v0.35.0 // indirect
	golang.org/x/sys v0.30.0 // indirect
	golang.org/x/text v0.22.0 // indirect
	google.golang.org/genproto/googleapis/rpc v0.0.0-20240814211410-ddb44dafa142 // indirect
	google.golang.org/protobuf v1.36.6 // indirect
)

replace github.com/lindewei490293415-droid/simple-client => ../upstream/simple-client
