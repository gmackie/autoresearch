package retrofit;
import java.lang.reflect.Method;
import retrofit.http.GET;
import retrofit.http.Query;
class RetrofitProbe {
    interface API {
        @GET("/page?fixed=1") Object fixed(@Query("q") String value);
        @GET("/page") Object dynamic(@Query("q") String value);
    }
    private static String build(String name, String value) throws Exception {
        Method method = API.class.getMethod(name, String.class);
        RestMethodInfo info = new RestMethodInfo(method);
        info.init();
        return new RequestBuilder(null).methodInfo(info)
            .apiUrl("http://example.invalid").args(new Object[]{value}).headers(null).build().getUrl();
    }
    public static void main(String[] args) throws Exception {
        System.out.println(build("fixed", null));
        System.out.println(build("fixed", "x y"));
        System.out.println(build("dynamic", null));
        System.out.println(build("dynamic", "x y"));
    }
}
