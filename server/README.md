# 后端构建与数据库迁移

在`server/`使用`Java 17`和仓库的`Maven Wrapper`。

```powershell
.\mvnw.cmd clean verify
.\mvnw.cmd spotless:check
.\mvnw.cmd compile spotbugs:check
```

`clean verify`已包含格式检查、静态检查和使用嵌入式测试数据库的用例。修改Java文件后可运行`.\mvnw.cmd spotless:apply`格式化。

## 空库初始化

本版使用全新的SQL Server数据库。管理员先在目标实例新建空库，核对实例、库名和登录身份，确认应用和Flyway指向同一库，再按下文执行迁移。已有部署保留原库，不把旧库连接串交给本版迁移命令。新库需重新注册、授权并主动导入歌单。日常启动只运行应用，重复启动保留本站数据。

已发布的`V1`至`V6`维持原校验值。`V7`检查旧表是否已有用户、平台账号、会话或曲目，发现这些数据会停止迁移。通过检查后，将个人数据外键指向`site_user`，为每个本站账号分配唯一的本机存储标识，按用户与平台限制绑定数。`V8`保存头像原图与裁剪参数。`V9`移除播放和页面状态表，这两类数据由浏览器按本站用户保存。`V10`建立本站歌单、成员与导入回执。`V11`保存每人最近30个搜索词。`V12`保存每次播放的来源身份、授权版本和计次阈值。

## 歌单导入重试

Next.js读取远程歌单前调用`POST /internal/v1/playlists/import/receipt`。请求带本站会话头，正文包含`requestId`（UUID）、`provider`、`providerPlaylistId`、`includeFavorites`（布尔值）、`accountId`（平台绑定ID）和`credentialVersion`。服务端检查当前用户的绑定和凭据版本，按本站用户、请求ID、平台及远程歌单ID查回执。命中时返回`200`，正文包含当前的本站歌单副本和用户喜欢的曲目ID列表。副本已删除时返回`404`。只有收到`204`才需要获取远程内容。提交时会在同一事务内再查一次回执，并发重试也只创建一份副本。

## Windows集成认证

部署时从服务环境读取`SPRING_DATASOURCE_URL`、`APP_INTERNAL_TOKEN`、`APP_CREDENTIAL_KEY`和`APP_CREDENTIAL_KEY_VERSION`。`APP_INTERNAL_TOKEN`与Next.js服务端使用同一值。`APP_CREDENTIAL_KEY`是一个经标准Base64编码的32字节随机密钥，`APP_CREDENTIAL_KEY_VERSION`为正整数，默认`1`。服务重启和同一部署的各实例需使用同一密钥及版本，已有凭据才能继续读取。新会话的有效期由`APP_SESSION_TTL`设置，默认`30d`。绑定、重新授权或解绑不会延长本站会话的有效期。

数据库连接串按架构文档第4.2节配置。实际实例或端口有差异时，在连接地址中指定。

在Next.js和Spring Boot的进程环境中将`APP_ASSET_MAX_BYTES`设为同一字节数，默认`10485760`（10 MiB）。两端允许multipart请求体额外占用`65536`字节，IIS的`maxAllowedContentLength`也设为文件上限加`65536`，默认`10551296`。

```powershell
$env:SPRING_DATASOURCE_URL = 'jdbc:sqlserver://<新库实例>;databaseName=<新库名>;integratedSecurity=true;authenticationScheme=NativeAuthentication;encrypt=true;trustServerCertificate=true'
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

## 原生SQL Server验收

默认的`clean verify`使用嵌入式数据库。要验证原生SQL Server的排序规则、迁移、账号隔离、混合歌单和历史，先由测试库管理员在隔离实例创建`lunarchant_a11_test`。使用不区分大小写的库排序规则，例如`Latin1_General_100_CI_AS`，专用测试身份应可以在该库内进行迁移和读写。

在`server/`设置`SQL_INTEGRATION_JDBC_URL`和测试库的登录方式。命名参数`databaseName=lunarchant_a11_test`放在地址之后。使用SQL登录时通过`SQL_INTEGRATION_USER`和`SQL_INTEGRATION_PASSWORD`传入测试库凭据；使用Windows集成认证时在连接串加`integratedSecurity=true;authenticationScheme=NativeAuthentication`，并让两个Java进程都能通过`PATH`加载匹配的JDBC DLL。

```powershell
$env:SQL_INTEGRATION_JDBC_URL = 'jdbc:sqlserver://127.0.0.1:14339;databaseName=lunarchant_a11_test;encrypt=true;trustServerCertificate=true'
$env:SPRING_DATASOURCE_URL = $env:SQL_INTEGRATION_JDBC_URL
# 用SQL登录时，让Flyway沿用同一组测试库凭据。
$env:FLYWAY_USER = $env:SQL_INTEGRATION_USER
$env:FLYWAY_PASSWORD = $env:SQL_INTEGRATION_PASSWORD
.\mvnw.cmd -Pdb-migration flyway:migrate flyway:validate
.\mvnw.cmd -Psql-integration verify
```

Failsafe用例只读取`SQL_INTEGRATION_*`指定的连接，在`lunarchant_a11_test`中核对Flyway的`V1`至`V12`。测试使用合成的平台身份，核对跨会话资料和设置、素材归属、万首导入顺序、搜索历史、换绑后的来源快照、事件分页和跨日统计。用例结束后回滚测试行。可用`-Dit.test=SqlServerAccountIT`单独选择原生用例。

启动真实Web联测时，先完成数据库迁移，再按上文启动Spring Boot并检查内部健康，最后配置Next.js的`APP_INTERNAL_BASE_URL`、同一`APP_INTERNAL_TOKEN`、`APP_PUBLIC_ORIGIN`及平台适配环境后启动Next.js。两个进程使用相同的素材上限。平台授权账号与实际媒体由验收环境提供；浏览器测试入口和验收矩阵见[Web A线测试说明](../web/tests/a/README.md)。
