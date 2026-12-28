// Run with Unity -batchmode -nographics -executeMethod CourtPhysicsBake.Run.
// Samples are dimensionless. The browser interpolates them at the actual contact.
using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEditor;
using UnityEditor.SceneManagement;
using System.IO;
using System;

public static class CourtPhysicsBake {
    [Serializable] class Profile {
        public string version = Application.unityVersion;
        public float[] kick = new float[11];
        public float[] twist = new float[11];
        public float[] transfer = new float[7*9];
        public float[] bounce = new float[7*9];
    }
    static GameObject Add(Scene s, string name, Vector3 p) {
        var go = new GameObject(name);
        SceneManager.MoveGameObjectToScene(go, s);
        go.transform.position=p;
        return go;
    }
    static Rigidbody Dynamic(GameObject go, Vector3 v) {
        var rb = go.AddComponent<Rigidbody>();
        rb.useGravity=false; rb.linearDamping=0; rb.angularDamping=0;
        rb.maxAngularVelocity=100; rb.solverVelocityIterations=12;
        rb.linearVelocity=v;
        return rb;
    }
    static PhysicsMaterial Surface(float restitution, float friction) {
        return new PhysicsMaterial {bounciness=restitution, dynamicFriction=friction, staticFriction=friction};
    }
    public static void Run() {
        var court=AssetDatabase.LoadAssetAtPath<GameObject>("Assets/Hardcourt.fbx");
        if(!court) throw new Exception("Court not imported");
        var lines = Array.Find(court.GetComponentsInChildren<MeshFilter>(), f => f.name=="Line");
        if (!lines) throw new Exception("No court markings");
        Debug.Log("Blender court: " + lines.sharedMesh.bounds.size);
        var scene=EditorSceneManager.NewPreviewScene();
        var world=scene.GetPhysicsScene();
        var data=new Profile();
        var strings=Surface(.78f, .05f);
        var acrylic=Surface(.565f, .24f);
        var courtFloor=Add(scene,"Hardcourt",new Vector3(0,-.25f,0)).AddComponent<BoxCollider>();
        courtFloor.size=new Vector3(18.288f,.5f,36.576f); courtFloor.sharedMaterial=acrylic;
        // Impulse transfer for normal impacts at increasing distances from centre.
        var pad=Add(scene,"String contact patch",new Vector3(0,4,0)).AddComponent<SphereCollider>();
        pad.radius=.27f; pad.sharedMaterial=strings;
        for (int i=0;i<11;i++) {
            var board=Add(scene,"Tabletop",new Vector3(-i*.105f,4,.41f));
            var top=board.AddComponent<BoxCollider>();top.size=new Vector3(3.5f,2.1f,.18f);top.sharedMaterial=strings;
            var rb=Dynamic(board,new Vector3(0,0,-16));
            Physics.SyncTransforms();
            for(int k=0;k<24;k++)world.Simulate(1f/1800);
            data.kick[i]=1+rb.linearVelocity.z/16;
            data.twist[i]=Mathf.Abs(rb.angularVelocity.y/16);
            UnityEngine.Object.DestroyImmediate(board);
        }
        // The visible spinning table supplies floor clearance in the browser. Use an
        // equivalent rolling radius here to isolate contact friction from geometry.
        for(int slope=0;slope<7;slope++)for(int spin=0;spin<9;spin++) {
            int id=slope*9+spin;
            float normal=16*(.2f+slope*.1f);
            var go=Add(scene,"Rolling contact",new Vector3(0,.922f,0));
            var c=go.AddComponent<SphereCollider>(); c.radius=.9f;c.sharedMaterial=acrylic;
            var rb=Dynamic(go,new Vector3(0,-normal,16));
            rb.angularVelocity=Vector3.right*((spin*.25f-.75f)*16/.9f);
            Physics.SyncTransforms();
            for(int k=0;k<32;k++)world.Simulate(1f/1800);
            data.transfer[id]=rb.linearVelocity.z/16;
            data.bounce[id]=rb.linearVelocity.y/normal;
            if(data.bounce[id]<=0)throw new Exception("Missed floor sample "+id);
            UnityEngine.Object.DestroyImmediate(go);
        }
        EditorSceneManager.ClosePreviewScene(scene);
        if(data.kick[0]<1 || data.kick[10]>=data.kick[0])throw new Exception("Invalid contact response");
        File.WriteAllText(Path.Combine(Application.dataPath,"../response.json"),JsonUtility.ToJson(data,true));
        Debug.Log("Sampled 74 contacts with Unity " + Application.unityVersion);
    }
}
