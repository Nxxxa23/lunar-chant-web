# 后端构建与数据库迁移

在`server/`使用`Java 17`和仓库的`Maven Wrapper`。

```powershell
.\mvnw.cmd clean verify
.\mvnw.cmd spotless:check
.\mvnw.cmd compile spotbugs:check
```

`clean verify`已包含格式检查、静态检查和使用嵌入式测试数据库的用例。修改Java文件后可运行`.\mvnw.cmd spotless:apply`格式化。

## Windows集成认证

部署时从服务环境读取`SPRING_DATASOURCE_URL`、`APP_INTERNAL_TOKEN`、`APP_CREDENTIAL_KEY`和`APP_CREDENTIAL_KEY_VERSION`。`APP_INTERNAL_TOKEN`与Next.js服务端使用同一值。`APP_CREDENTIAL_KEY`是一个经标准Base64编码的32字节随机密钥，`APP_CREDENTIAL_KEY_VERSION`为正整数，默认`1`。服务重启和同一部署的各实例需使用同一密钥及版本，已有凭据才能继续读取。新会话的有效期由`APP_SESSION_TTL`设置，默认`30d`。账号切换和授权已有会话沿用该会话的到期时间。

数据库连接串按架构文档第4.2节配置。实际实例或端口有差异时，在连接地址中指定。

在Next.js和Spring Boot的进程环境中将`APP_ASSET_MAX_BYTES`设为同一字节数，默认`10485760`（10 MiB）。两端允许multipart请求体额外占用`65536`字节，IIS的`maxAllowedContentLength`也设为文件上限加`65536`，默认`10551296`。

```powershell
$env:SPRING_DATASOURCE_URL = 'jdbc:sqlserver://iZxdn0dq4fk47tZ;databaseName=MyControlDatabase;integratedSecurity=true;authenticationScheme=NativeAuthentication;encrypt=true;trustServerCertificate=true'
```

将版本和JVM位数与驱动匹配的`mssql-jdbc_auth-<version>-<arch>.dll`放在服务可读的目录。当前驱动由Spring Boot管理，可用`.\mvnw.cmd dependency:tree "-Dincludes=com.microsoft.sqlserver:mssql-jdbc"`核对版本。分别在迁移身份和运行身份下用`SELECT SUSER_SNAME(), DB_NAME()`核对登录名及数据库。

使用具有DDL权限的独立Windows身份运行迁移。Flyway创建`lunarchant`架构及迁移记录表，并按顺序执行`src/main/resources/db/migration/`中的脚本。

```powershell
$env:MAVEN_OPTS = '-Djava.library.path=C:\LunarChant\native'
.\mvnw.cmd -Pdb-migration flyway:migrate
.\mvnw.cmd -Pdb-migration flyway:validate
```

用仅具备应用所需读写权限的Windows服务身份启动后端。后端监听`127.0.0.1:8080`，迁移由上面的命令执行。

```powershell
java '-Djava.library.path=C:\LunarChant\native' -jar target/lunarchant-server-0.0.1-SNAPSHOT.jar
```

通过`GET /internal/v1/health`检查应用身份能否执行数据库查询。带有效内部令牌且查询成功时返回`200`与`{"status":"UP"}`，数据库不可用时返回`503 SERVICE_UNAVAILABLE`，无效或缺少内部令牌返回`401 INTERNAL_UNAUTHORIZED`。服务回传符合`[A-Za-z0-9][A-Za-z0-9._-]{0,127}`的`X-Request-Id`以关联Next.js日志，缺失或格式有误时生成UUID。

```powershell
Invoke-RestMethod -Uri 'http://127.0.0.1:8080/internal/v1/health' -Headers @{ Authorization = "Bearer $env:APP_INTERNAL_TOKEN"; 'X-Request-Id' = 'server-health-check' }
```

## 首份迁移验收

在默认排序规则不区分大小写的隔离SQL Server测试库里执行迁移，再用具备测试库读写权限的身份运行下面的用例。用例检查平台账号和曲目键的唯一性，验证两个只差字母大小写的公开曲目ID可以共存，最后回滚测试行。

```powershell
sqlcmd -S '<测试实例或主机,端口>' -d '<隔离测试库名>' -E -C -b -f 65001 -i src/test/resources/sql/a01-baseline.sql
```
