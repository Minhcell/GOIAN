# Làm rối + tối ưu mã Java, ẩn tên gốc
-optimizationpasses 5
-repackageclasses ''
-allowaccessmodification
-overloadaggressively
-renamesourcefileattribute ''
-keepattributes !SourceFile,!LineNumberTable

# Giữ các hàm được JavaScript gọi qua cầu Android (nếu đổi tên sẽ hỏng)
-keepclassmembers class app.secure.call.MainActivity$Bridge {
    @android.webkit.JavascriptInterface <methods>;
}
# Activity, Service, Receiver phải giữ tên để hệ thống gọi được
-keep class app.secure.call.MainActivity { public <init>(...); }
-keep class app.secure.call.OnlineService { public <init>(...); }
-keep class app.secure.call.CallActionReceiver { public <init>(...); }
-dontwarn org.json.**
-keep class androidx.webkit.** { *; }
-dontwarn androidx.webkit.**
